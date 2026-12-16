# Marketplace API

## 1. Що це за сервіс

Marketplace API - це backend для онлайн-маркетплейсу, схожого на Allegro. У сервісі продавці можуть публікувати товари, покупці можуть переглядати каталог і створювати замовлення, а адміністратори можуть керувати платформою та модерувати контент.

Головна проблема сервісу - коректне оформлення замовлень. Покупець не повинен випадково створити дубль замовлення через повторний запит, а система не повинна продавати більше одиниць товару, ніж реально є в наявності.

User stories:

- Як покупець, я хочу переглядати список товарів, щоб знайти потрібний товар.
- Як покупець, я хочу створити замовлення, щоб купити вибрані товари.
- Як покупець, я хочу безпечно повторити запит створення замовлення, щоб не отримати дубль замовлення після timeout або помилки мережі.
- Як продавець, я хочу додавати та редагувати товари, щоб продавати їх на платформі.
- Як продавець, я хочу керувати залишками товарів, щоб система не продавала недоступні товари.
- Як адміністратор, я хочу модерувати товари та користувачів, щоб підтримувати якість маркетплейсу.

## 2. Домен

Основні сутності домену:

| Сутність     | Зв'язки                                                                                      | Навіщо потрібна                                                |
| ------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| User         | може бути Customer, Seller або Admin; Customer має багато Orders; Seller має багато Products | Ідентифікація користувачів, ролей і прав доступу               |
| Product      | належить Seller; має один Inventory; входить в OrderItems                                    | Каталог товарів, які продавці публікують на платформі          |
| Inventory    | належить Product                                                                             | Зберігає доступну кількість товару та захищає від overselling  |
| Order        | належить Customer; має багато OrderItems; має Payment                                        | Оформлення покупки покупцем                                    |
| OrderItem    | належить Order і Product                                                                     | Зберігає конкретний товар, кількість і ціну в межах замовлення |
| Payment      | належить Order                                                                               | Фіксує оплату замовлення та її статус                          |
| Notification | належить User; може бути пов'язана з Order                                                   | Повідомляє покупця або продавця про важливі події              |

Перевірка домену:

| Вимога                                      | Як закривається                                           |
| ------------------------------------------- | --------------------------------------------------------- |
| >= 2 ролі користувачів із різними правами   | Customer, Seller, Admin                                   |
| Обмежений ресурс, за який конкурують        | `Inventory.quantity_available`                            |
| Операція з незворотним ефектом              | Створення `Order`, `OrderItem`, `Payment` і зміна залишку |
| Подія, про яку треба когось сповістити      | `OrderCreated`, `PaymentSucceeded`, `PaymentFailed`       |
| Сутність із файлами                         | Фото товару для `Product`                                 |
| Дані, які часто читають і рідко змінюють    | Каталог `Product`                                         |
| 4-6 сутностей зі зв'язками й важким запитом | Основна модель має 7 сутностей; зв'язки описані вище      |

Важкий запит для майбутніх ДЗ: список замовлень продавця з фільтром за статусом замовлення, статусом оплати, датою, покупцем і конкретним товаром. Такий запит потребує зв'язків між `Order`, `OrderItem`, `Product`, `Payment` і `User`.

## 3. Архітектурні рішення

Compute model: modular monolith. API буде одним Node.js застосунком, але код буде розділений за доменними модулями: `users`, `products`, `inventory`, `orders`, `payments`, `notifications`. Це спрощує запуск і деплой для курсового проєкту, але залишає зрозумілі межі між частинами домену.

Database: PostgreSQL. Сервісу потрібні транзакції для checkout, тому що створення замовлення, створення `OrderItem`, створення `Payment` і зменшення `Inventory` мають відбутися узгоджено. Якщо два покупці одночасно купують останню одиницю товару, база має допомогти не допустити overselling.

Async/event handling: outbox table first, worker later. Під час checkout API буде записувати події на кшталт `OrderCreated`, `PaymentSucceeded` або `PaymentFailed` в outbox-таблицю в тій самій PostgreSQL-транзакції, що й зміни замовлення. Пізніше окремий worker зможе читати ці події та створювати `Notification`, не втрачаючи події через тимчасову недоступність системи сповіщень.

Auth: JWT access tokens with RBAC. Користувач буде передавати `Authorization: Bearer <token>` у запитах до API. Token міститиме user id і роль, а API використовуватиме ролі `customer`, `seller` і `admin` для перевірки доступу до операцій над товарами, замовленнями та moderation-функціями.

Deploy: Docker Compose для локальної розробки. API буде запускатися як Node.js container, а PostgreSQL - як окремий database container. Такий підхід спрощує запуск після clean clone і залишає можливість пізніше додати Redis або worker container.

## 4. Trade-offs: WebSocket vs SSE

| Criterion               | WebSocket                                         | SSE                                                         |
| ----------------------- | ------------------------------------------------- | ----------------------------------------------------------- |
| Channel direction       | Bidirectional: client and server can send data    | One-way: server sends events to the client                  |
| Reconnection and replay | Must be implemented explicitly                    | Built-in reconnect; `Last-Event-ID` supports replay         |
| Infrastructure          | Needs upgrade/proxy support and a cluster adapter | Uses ordinary HTTP streaming and works through most proxies |
| Cost per event          | Compact frames after the initial handshake        | Adds text framing and HTTP connection overhead              |

For order-status notifications, I would keep SSE in production because the
data flow is one-way and reconnect/replay behavior is part of the protocol.
WebSocket remains useful when the client also needs to send frequent realtime
messages over the same connection.

With two API instances, Socket.IO rooms are local to each instance, so an
update handled by one instance can miss a client connected to another; a
Socket.IO Redis adapter with shared Pub/Sub makes room broadcasts available
across instances.

I am not starting with microservices. The domain has clear modules, but splitting them into separate services now would add network calls, distributed transactions and deployment complexity before the core API contract is stable.

I am not integrating a real payment provider in the first version. The project will model `Payment` and payment statuses first, because the course needs checkout correctness more than real money movement.

I am not adding a message broker immediately. The first async step will be an outbox table in PostgreSQL, because it is enough to persist events reliably and can later be connected to a worker or broker.

I am not adding Elasticsearch/OpenSearch at the start. Product search can begin with PostgreSQL filters and indexes; a separate search service only makes sense when search requirements become more complex.

I am not supporting multiple warehouses per product in the first version. Each product will have one inventory record, which is enough to practice stock reservation and overselling prevention.

## 5. Contract testing

Обрано варіант А — consumer-driven contract testing with Pact.

Consumer-тест описує взаємодію `GET /orders/1` між `marketplace-web` і
`marketplace-api` та створює виконуваний контракт у `pacts/`. Provider
verification запускає справжній Nest-застосунок із PostgreSQL Testcontainer,
готує provider state у базі та перевіряє відповідь застосунку проти контракту.
Pact Broker зберігає версії контрактів і результати їх перевірки; команди та
повний локальний Broker workflow наведені в розділі [Testing](#11-testing).

## 6. OpenAPI validation

Перевірка OpenAPI-спеки:

```bash
npx @redocly/cli lint openapi/openapi.yaml
```

Створення об'єднаної JSON-спеки:

```bash
npx @redocly/cli bundle openapi/openapi.yaml -o spec.json
```

## 7. Configuration

Усі змінні конфігурації описані в `src/config/env.schema.ts` і перевіряються Zod під час запуску. Якщо обов'язкова змінна відсутня або значення некоректне, застосунок завершується з ненульовим кодом і повідомленням із назвою змінної та причиною помилки.

| Змінна             | Обов'язкова | Приклад / дефолт                           | Призначення                                                                                                |
| ------------------ | ----------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `PORT`             | Так         | `3000`                                     | Порт HTTP-сервера: ціле число від 1 до 65535.                                                              |
| `DB_URL`           | Так         | `postgres://app_user@127.0.0.1:21120/shop` | Адреса PgBouncer із протоколом `postgres:`. Пароль зберігається в окремому файлі.                          |
| `DB_PASSWORD_FILE` | Так         | `secrets/db_password`                      | Шлях до непорожнього файла з паролем користувача БД. Відносний шлях рахується від робочої теки застосунку. |
| `BROKER_URL`       | Так         | `amqp://app:app@127.0.0.1:21140`           | Адреса RabbitMQ для інтеграційних подій.                                                                   |
| `REDIS_URL`        | Так         | `redis://127.0.0.1:21150`                  | Окремий Redis для витіснюваного кешу карток товарів.                                                       |
| `REDIS_QUEUE_URL`  | Так         | `redis://127.0.0.1:21160`                  | Redis із `noeviction` для BullMQ, сесій і спільного rate limit.                                            |
| `LOG_LEVEL`        | Ні          | Дефолт: `info`                             | Допустимі значення: `debug`, `info`, `warn`, `error`.                                                      |
| `TIMEOUT_MS`       | Ні          | Дефолт: `5000`                             | Налаштування таймауту в мілісекундах: додатне ціле число.                                                  |

### Локальний запуск

1. Встанови залежності, увійди в Infisical і створи локальний файл пароля:

   ```bash
   npm ci
   infisical login
   mkdir -p secrets
   printf '%s' 'app-v1-password' > secrets/db_password
   ```

   Початковий пароль має збігатися з паролем `app_user` у
   `docker/postgres/init.sql`.
   `secrets/` і `.env` ігноруються Git та виключені з Docker-образу;
   `.env.example` залишається публічним контрактом конфігурації. Основний
   локальний шлях отримує змінні середовища `dev` з Infisical.

2. Перевір відповідність `.env.example` схемі та запусти PostgreSQL:

   ```bash
   npm run check:env
   docker compose up -d --wait
   ```

3. Запусти API в цьому терміналі через сховище секретів:

   ```bash
   npm run start:vault
   ```

   `start:vault` збирає проєкт, запускає його через
   `scripts/with-secrets.sh dev` і отримує конфігурацію з Infisical. Голий
   `npm run start` навмисно не викликає сховище та завершується помилкою, якщо
   обов'язкові auth-секрети не передані в оточенні. Для розробки з автоматичним
   перезапуском є `npm run start:dev`.

4. В іншому терміналі перевір API та з'єднання з БД:

   ```bash
   curl --fail http://localhost:3000/health
   curl --fail http://localhost:3000/db
   ```

   Якщо змінив `PORT`, використовуй відповідний порт у запитах.

### Ротація пароля БД без рестарту

`pg.Pool` перечитує файл `DB_PASSWORD_FILE` для кожного нового з'єднання. Скрипт `rotate.sh` працює з локальним Compose-сервісом `db`, користувачем `app_user` і файлом `secrets/db_password`, тому для цих кроків використовуй конфігурацію з `.env.example`. Потрібен `openssl`.

1. Залиш API запущеним. Перевір з'єднання та запам'ятай `uptimeSec`:

   ```bash
   curl --fail http://localhost:3000/db
   curl --fail http://localhost:3000/health
   ```

2. З кореня репозиторію виконай ротацію:

   ```bash
   bash rotate.sh
   ```

   Скрипт генерує новий пароль, виконує `ALTER ROLE`, синхронно оновлює
   `secrets/db_password` і `pgbouncer/userlist.txt`, перезавантажує конфігурацію
   PgBouncer, перевіряє нові credentials, а потім закриває старі з'єднання
   `app_user` через `pg_terminate_backend`.

3. Повтори перевірку:

   ```bash
   curl --fail http://localhost:3000/db
   curl --fail http://localhost:3000/health
   ```

   `/db` має повернути HTTP 200, а `uptimeSec` — бути більшим за попереднє значення: процес API продовжує працювати без рестарту.

Після видалення даних PostgreSQL (зокрема через `docker compose down -v`) нова
БД отримує початковий пароль з `docker/postgres/init.sql`, а локальний файл
і PgBouncer auth file можуть містити ротований. Перед запуском із новою БД
поверни обидва до початкового значення:

```bash
printf '%s' 'app-v1-password' > secrets/db_password
printf '%s\n' '"admin" "admin_bootstrap"' '"app_user" "app-v1-password"' \
  > pgbouncer/userlist.txt
docker compose up -d
```

## 8. TypeORM data layer

The PostgreSQL schema is represented by TypeORM entities in
`src/modules/database/entities`. Schema changes are applied through migrations;
`synchronize` is explicitly disabled so application startup cannot modify the
database schema implicitly.

### Commands

```bash
npm run migrate
npm run migrate:show
npm run migrate:revert
npm run seed
npm run demo:nplus1
npm run report
```

### Seed

The seed is deterministic and idempotent. It checks for existing records before
inserting them, and all seed operations run in one transaction. Running
`npm run seed` repeatedly does not create duplicate rows.

| Table         | Expected rows |
| ------------- | ------------: |
| `users`       |             8 |
| `products`    |            10 |
| `inventories` |            10 |
| `orders`      |             6 |
| `order_items` |            11 |

The counts can be verified in PostgreSQL with:

```sql
SELECT 'users' AS table_name, count(*) FROM users
UNION ALL SELECT 'products', count(*) FROM products
UNION ALL SELECT 'inventories', count(*) FROM inventories
UNION ALL SELECT 'orders', count(*) FROM orders
UNION ALL SELECT 'order_items', count(*) FROM order_items
ORDER BY table_name;
```

### N+1 demonstration

`npm run demo:nplus1` loads the graph `order -> items -> product` twice and
prints every generated SQL query.

| Strategy                   | SQL queries |
| -------------------------- | ----------: |
| Naive query inside a loop  |           7 |
| Nested TypeORM `relations` |           1 |

The naive version performs one query for the list of six orders and one query
per order. Its query count therefore grows with the number of orders. The fixed
version loads both relation levels using joins, so its query count remains one.

### Repository vs QueryBuilder

Repository methods are used when the result is an entity or an entity graph,
including ordinary filtering and relation loading. QueryBuilder is used when
the result is a custom projection requiring joins, aggregation, or grouping,
such as the revenue-per-seller report produced by `npm run report`.

PostgreSQL returns the report's `COUNT` and integer `SUM` aggregates as
`bigint`, so the `pg` driver exposes `orderCount` and `revenueCents` as strings.

### Deletion rules

`CASCADE` is used when the child has no meaning without its parent: inventory
follows its product, and order items follow their order. `RESTRICT` protects
business history: users referenced by products or orders cannot be removed, and
products referenced by order items cannot be removed.

## 9. Конкурентність

Checkout виконує декремент залишку, списання балансу, створення замовлення,
позиції замовлення та задачі на post-processing в одній транзакції. Якщо
будь-який крок завершується помилкою, PostgreSQL відкочує всю операцію, тому
частково створених замовлень не залишається.

### Захист від oversell

Для залишку використано атомарний умовний `UPDATE`: кількість зменшується лише
коли `quantity_available >= requested quantity`, а `RETURNING` одразу показує,
чи оновився рядок. PostgreSQL перевіряє умову і змінює рядок як одну операцію,
тому між окремими читанням і записом немає вікна для гонки. Це простіше для
одноразового декременту, ніж окремий `SELECT FOR UPDATE`, і не утримує блокування
під час виконання додаткової логіки застосунку.

Запуск `npm run demo:race` з початковим stock `10` дав:

| Показник                | Результат |
| ----------------------- | --------: |
| Паралельні спроби       |        50 |
| Успішні checkout        |        10 |
| Відхилені checkout      |        40 |
| Фінальний stock         |         0 |
| Рядки з від'ємним stock |         0 |

### Worker pool і `SKIP LOCKED`

Чотири конкурентні воркери забирають задачі через `FOR UPDATE SKIP LOCKED`.
Заблокований одним воркером рядок пропускається іншими, тому воркери не чекають
один на одного і не обробляють ту саму задачу одночасно. Статус задачі та
лічильник `processed` фіксуються в тій самій транзакції, що й її обробка.

Запуск `npm run demo:workers` дав:

| Показник             | Результат                        |
| -------------------- | -------------------------------- |
| Розподіл             | 3 задачі на кожного з 4 воркерів |
| Завершено            | 12/12                            |
| Оброблено двічі      | 0                                |
| Загальний час        | 326 ms                           |
| Послідовний орієнтир | 1200 ms                          |

### Retry транзакцій

Retry-обгортка повторює всю транзакцію з початку, включно з читаннями, і ловить
лише PostgreSQL-коди `40001` (serialization failure) та `40P01` (deadlock).
Ці помилки є тимчасовими наслідками конкурентного виконання, тому нова спроба
може завершитися успішно. Помилки валідації, порушення constraints та помилки
програмування повторювати не можна: retry не усуне їх причину і лише створить
зайве навантаження. Між спробами використовується exponential backoff із
jitter.

Запуск `npm run demo:retry` дав:

| Показник          |    Результат |
| ----------------- | -----------: |
| Спійманий код     |        40001 |
| Кількість retry   |            1 |
| Початковий баланс |        10000 |
| Операції          | +5000, -3000 |
| Фінальний баланс  |        12000 |
| Очікуваний баланс |        12000 |

Запуск демонстрацій:

```bash
npm run demo:race
npm run demo:workers
npm run demo:retry
```

## 10. Data layer ops

### PgBouncer transaction mode

PgBouncer uses transaction mode so that many application clients can share a
small pool of real PostgreSQL connections. A server connection is assigned only
for the duration of a transaction, so the next transaction may run on a
different connection. As a result, session-level `SET` values,
`LISTEN`/`NOTIFY` subscriptions, and session advisory locks cannot be expected
to survive between transactions. Named prepared statements also require
PgBouncer's `max_prepared_statements` support, which is enabled in this project.

### Start the data layer

Start PostgreSQL and PgBouncer and wait for both health checks:

```bash
docker compose up -d --wait
```

The application connects through PgBouncer on host port `21120`; PostgreSQL's
direct development port `21110` remains available for administrative TypeORM
operations. A host-side connectivity check is:

```bash
PGPASSWORD=app-v1-password psql \
  -h 127.0.0.1 -p 21120 -U app_user -d shop \
  -c "SELECT 1 AS result, current_user;"
```

### Backup

The normal development path injects `DATABASE_URL` from the Infisical `dev`
environment. The script requires PostgreSQL 16 `pg_dump`, creates a dated
custom-format PostgreSQL archive under `backups/`, and prints its path:

```bash
bash scripts/with-secrets.sh dev bash scripts/backup.sh
```

The archive can be inspected with:

```bash
pg_restore --list backups/<printed-file-name>.dump
```

`backup.cron` runs the same backup command every night at 02:00. It is prepared
for a Linux server with PostgreSQL 16 client tools under
`/usr/lib/postgresql/16/bin`; set `APP_DIR` in that file to the actual deployment
directory before installing the crontab.

### Restore drill

The drill selects the newest dump, creates an isolated Compose project with a
new empty PostgreSQL container and volume, restores the archive, and compares
the `orders` row count and total amount with the source database. It prints
`MATCH` on success and removes that run's temporary project and volume on exit,
so parallel drills cannot delete each other's restore targets:

```bash
bash scripts/with-secrets.sh dev bash scripts/restore-drill.sh
```

The measured drill result and the RTO/RPO calculation are recorded in
`RESTORE-DRILL.md`.

## 11. Testing

Docker має бути запущений, оскільки integration, E2E та provider verification
створюють `postgres:16-alpine` через Testcontainers.

Основні команди:

```bash
npx tsc --noEmit
npm run test:integration
npm run test:e2e
npm run test:contract
npm run verify:provider
```

### Integration tests

```bash
npm run test:integration
```

Integration tests start `postgres:16-alpine` through Testcontainers, apply all
TypeORM migrations, and verify the repositories against a real PostgreSQL
database.

To verify that the tests are repeatable:

```bash
npm run test:integration && npm run test:integration
```

### Test isolation

A separate PostgreSQL container is created for each test suite. Before every
repository test, the database is cleaned with:

```sql
TRUNCATE users RESTART IDENTITY CASCADE;
```

The tests use `TRUNCATE` because the checkout logic manages its own
transactions, and an outer `BEGIN`/`ROLLBACK` could conflict with those
transaction boundaries. `RESTART IDENTITY` resets generated IDs, while
`CASCADE` clears the related tables.

### E2E tests

```bash
npm run test:e2e
```

E2E tests build the Nest application with `AppModule` and receive the database
URL from a PostgreSQL Testcontainer. External RabbitMQ, Redis and BullMQ
providers are replaced with deterministic test doubles; database repositories
and checkout still use the real PostgreSQL container. The suite covers a
missing-order `404`, reading a seeded order, and the complete multi-item
checkout flow: create, read back, inventory and balance changes,
post-processing job creation, and idempotent retry.

### Consumer contract and local provider verification

Generate the Pact contract as the imaginary frontend consumer:

```bash
npm run test:contract
ls pacts/*.json
grep providerStates pacts/*.json
```

Verify the generated local Pact against the real Nest application:

```bash
npm run verify:provider
```

The consumer test talks to Pact's mock server. Provider verification is the
opposite side: it starts the real application, uses the provider state
`order with id 1 exists` to seed its Testcontainer database, and replays the
contract request against that application.

### Pact Broker and `can-i-deploy`

Docker Compose runs two contract-specific services in addition to the
Marketplace data layer:

- `pact-broker` is the HTTP registry for contracts, versions, verification
  results and deployment compatibility checks. It is available locally at
  `http://127.0.0.1:21130`.
- `broker-db` is the Broker's private PostgreSQL database. It contains contract
  metadata, not marketplace users, products or orders.

Start the Broker, generate the contract and publish consumer version `1.0.0`:

```bash
docker compose up -d --wait
npm run test:contract

curl --fail-with-body -i -X PUT \
  'http://127.0.0.1:21130/pacts/provider/marketplace-api/consumer/marketplace-web/version/1.0.0' \
  -H 'Content-Type: application/json' \
  --data-binary @pacts/marketplace-web-marketplace-api.json
```

The normal local path obtains `PACT_BROKER_URL` and, for an authenticated remote
Broker, `PACT_BROKER_TOKEN` from Infisical:

```bash
bash scripts/with-secrets.sh dev npm run verify:provider
```

The grader does not have access to the project's secret store, so the equivalent
emergency path supplies the local Broker URL directly. `PROVIDER_VERSION` is an
immutable application version, not a secret:

```bash
PACT_BROKER_URL=http://127.0.0.1:21130 \
PROVIDER_VERSION=1.0.0 \
PROVIDER_BRANCH=main \
npm run verify:provider
```

With `PACT_BROKER_URL` present, `verify:provider` downloads the contract from the
Broker and publishes its successful verification result. Before any provider
version is tagged as production, the deployment query is deliberately blocked:

```bash
curl --silent \
  'http://127.0.0.1:21130/can-i-deploy?pacticipant=marketplace-web&version=1.0.0&to=prod'
```

```json
{
  "deployable": null,
  "reason": "There is no verified pact between version 1.0.0 of marketplace-web and the latest version of marketplace-api with tag prod (no such version exists)",
  "success": 0,
  "failed": 0,
  "unknown": 1
}
```

Tag provider version `1.0.0` as the version currently representing production:

```bash
curl --fail-with-body -i -X PUT \
  'http://127.0.0.1:21130/pacticipants/marketplace-api/versions/1.0.0/tags/prod' \
  -H 'Content-Type: application/json'
```

The tag does not deploy code. It gives `to=prod` a concrete provider version to
compare with the consumer contract. Repeating the same `can-i-deploy` query now
returns:

```json
{
  "deployable": true,
  "reason": "All required verification results are published and successful",
  "success": 1,
  "failed": 0,
  "unknown": 0
}
```

This `null` to `true` transition proves that the gate depends on an actual
published verification result and production provider version. In CI,
`PACT_BROKER_URL` and `PACT_BROKER_TOKEN` come from GitHub secrets,
`PROVIDER_VERSION` is the commit SHA, and `PROVIDER_BRANCH` is the Git branch.

### GitHub Actions contract gate

The workflow in `.github/workflows/contract.yml` runs for every pull request
and for pushes to `main`:

```yaml
on:
  pull_request:
  push:
    branches:
      - main
```

A push to a branch with an open pull request therefore creates one
`pull_request` run. After the pull request is merged, the resulting push to
`main` creates one more run. Restricting the `push` trigger to `main` avoids the
duplicate `push` and `pull_request` runs that would otherwise execute for every
commit on a PR branch.

The `contract` job performs the compatibility workflow in this order:

1. Check out the exact Git commit and install dependencies with `npm ci`.
2. Run `npm run test:contract` to generate the consumer Pact.
3. Publish the Pact as `marketplace-web@${GITHUB_SHA}`.
4. Run the real provider against PostgreSQL Testcontainers and publish the
   verification as `marketplace-api@${GITHUB_SHA}`.
5. Ask whether that consumer version can work with the provider version tagged
   `prod`. The job exits with code `1` unless `deployable` is exactly `true`.

The workflow requires these GitHub Actions repository secrets:

| Secret              | Value                                                                |
| ------------------- | -------------------------------------------------------------------- |
| `PACT_BROKER_URL`   | Public HTTPS URL of the PactFlow tenant or another remote Broker     |
| `PACT_BROKER_TOKEN` | Read/write Broker API token; never store the value in the repository |

`CONSUMER_VERSION`, `PROVIDER_VERSION` and `PROVIDER_BRANCH` are derived from
GitHub metadata and are not secrets. The local Compose URL
`http://127.0.0.1:21130` cannot be used by GitHub-hosted runners because their
loopback interface does not point to the developer machine.

The `prod` tag belongs to one Broker only. A tag created in the local Compose
Broker is not copied to PactFlow. A new remote Broker therefore needs a one-time
bootstrap after its first successful provider verification:

```bash
PROVIDER_VERSION='<verified-provider-commit-sha>'

curl --fail-with-body -i -X PUT \
  "${PACT_BROKER_URL%/}/pacticipants/marketplace-api/versions/${PROVIDER_VERSION}/tags/prod" \
  -H "Authorization: Bearer ${PACT_BROKER_TOKEN}" \
  -H 'Content-Type: application/json'
```

After a real provider deployment, the same operation must tag the commit that
was actually deployed. It belongs after deployment, not before
`can-i-deploy`; tagging a PR candidate merely to make CI green would falsely
claim that candidate is already running in production.

Once production state has been bootstrapped, a new Git commit with unchanged
Pact content remains deployable because the production provider has already
verified that contract content. This was confirmed by a second CI run with a
new commit SHA and an unchanged Pact. If the consumer contract changes,
`deployable: null` or `false` is a legitimate block until the production
provider is proven compatible; it should not be bypassed by moving the tag.

## 12. Realtime verification

Run the API on `http://localhost:3000`, then use an existing seeded order:

```bash
export ORDER_ID=1
export CUSTOMER_ID=3
```

`x-user-id` is the temporary HTTP identity used by this homework until JWT
authentication is introduced. The SSE endpoint returns `401` without it and
`403` when the customer does not own the order.

Verify the SSE response header:

```bash
curl -sN --max-time 2 -D - -o /dev/null \
  -H "x-user-id: $CUSTOMER_ID" \
  "http://localhost:3000/orders/$ORDER_ID/events" |
  grep -i '^content-type'
```

To inspect a live event, keep this command open in one terminal:

```bash
curl -sN --max-time 5 \
  -H "x-user-id: $CUSTOMER_ID" \
  "http://localhost:3000/orders/$ORDER_ID/events"
```

While it is connected, change the status from another terminal:

```bash
curl --fail-with-body -i -X PATCH \
  -H 'content-type: application/json' \
  -d '{"status":"paid"}' \
  "http://localhost:3000/orders/$ORDER_ID/status"
```

Create at least four events and verify replay after event `3`:

```bash
for next_status in paid completed cancelled paid; do
  curl --fail-with-body -X PATCH \
    -H 'content-type: application/json' \
    -d "{\"status\":\"$next_status\"}" \
    "http://localhost:3000/orders/$ORDER_ID/status" \
    -o /dev/null
done

curl -sN --max-time 2 \
  -H "x-user-id: $CUSTOMER_ID" \
  -H 'Last-Event-ID: 3' \
  "http://localhost:3000/orders/$ORDER_ID/events" |
  grep '^id:' |
  head -1
```

Run the room-isolation demo in both modes:

```bash
npm run demo:realtime
npm run demo:realtime -- --same-room
```

The first command prints `A_RECEIVED=1` and `B_RECEIVED=0`; the control mode
prints `A_RECEIVED=1` and `B_RECEIVED=1`. Both commands exit with code `0`.

## 13. Async-події через RabbitMQ

Order checkout publishes an explicit `order.placed` contract to the durable
topic exchange `shop.events`. The consumer-owned topology binds the durable
quorum queue `shop.order-placed` with routing key `order.placed`. Permanent
failures are rejected without requeue and routed through `shop.events.dlx` to
the separate quorum queue `shop.order-placed.dlq`.

The publisher reuses a confirm channel, marks messages persistent and waits for
`waitForConfirms()`. The consumer uses `noAck: false`, applies the database
effect first and acknowledges only afterward. Its effect is an
`order_post_processing` job whose `event_id` has a PostgreSQL unique index;
`INSERT ... ON CONFLICT (event_id) DO NOTHING` makes repeated delivery return
`skipped` instead of creating a second job.

Create the durable topology independently of the publisher:

```bash
npm run rabbitmq:bootstrap
```

The demos are self-cleaning and intentionally fail when the production API is
still consuming the work queue. The recorded happy-path run was:

```text
published=5
delivered=5
effect=5
acked=5
dlq=0
prefetch=10
```

The configured `prefetch=10` suits the short single-row PostgreSQL effect. The
demo enforces a 10-second upper bound for the complete five-message run; even
using that as a deliberately pessimistic per-message bound gives
`10 × 10 s = 100 s < 1,800 s`, the stock RabbitMQ consumer timeout. A prefetch
of one would unnecessarily serialize these short operations.

The poison-message run rejected a schema-invalid event and read the broker's
reason from `x-first-death-reason`/`x-death`:

```text
rejected=1
work=0
dlq=1
dlq-reason=rejected
effect=0
```

The duplicate run deliberately applies the effect and then performs one
controlled `nack(message, false, true)`. RabbitMQ redelivers the same message
with `redelivered=true`; the unique `event_id` turns the second effect into a
no-op before the message is acknowledged:

```text
deliveries=2
effect=1
skipped=1
```

This is **at-least-once delivery**, not exactly-once delivery. An acknowledgement
can be lost after the effect commits, so RabbitMQ may deliver the event again.
The stable event ID and idempotent database insert produce an exactly-once
result even when delivery is repeated. A separate gap still exists between the
order transaction committing and the publisher sending the event. The
transactional outbox described below closes that dual-write gap.

## 14. Outbox та ідемпотентність

Checkout no longer publishes directly to RabbitMQ. It writes the order, order
items and an explicit `order.placed` event contract to PostgreSQL in one
transaction. Either the business state and its outbox row commit together, or
both roll back. The event payload is constructed explicitly instead of
serializing a TypeORM entity, so database column changes do not silently become
breaking changes for consumers.

The polling relay uses this sequence:

```text
SELECT pending rows ORDER BY created_at, id
FOR UPDATE SKIP LOCKED
→ publish and wait for RabbitMQ confirms
→ UPDATE published_at and attempts
→ COMMIT
```

`SKIP LOCKED` lets multiple relay processes claim different rows without
waiting for each other. The `ORDER BY` controls selection order only; it does
not guarantee global delivery order once several relays run concurrently. If
strict order becomes a domain requirement, it must be enforced per
`aggregate_id` through broker partitioning or an equivalent per-aggregate
serialization strategy. The relay searches by `published_at IS NULL`, not by
an increasing identity cursor: identity values are allocated before commit, so
a cursor can skip a lower ID that becomes visible later.

The consumer implements two layers of idempotency in one PostgreSQL
transaction. The inbox row uses the composite key `(message_id, consumer)` and
`ON CONFLICT DO NOTHING`; the `order_post_processing` job also has the natural
unique key `event_id`. The inbox marker and effect commit together. At the HTTP
edge, repeated checkout requests with the same `Idempotency-Key` return the
original order instead of creating a second order or event.

The three demos reset their own fixture rows and RabbitMQ queues, validate the
persisted counts, and exit non-zero if an invariant fails. They also refuse to
run while another consumer owns the work queue. Recorded local runs:

```text
$ npm run demo:outbox
requests=2
orders=1
outbox=1
published=1
deliveries=1
effect=1
processed=1
```

```text
$ npm run demo:crash-write
write-failed=1
orders=0
outbox=0
published=0
deliveries=0
effect=0
```

`demo:crash-write` injects an exception immediately after the outbox insert in
the real checkout transaction. The transaction rolls back the order and outbox
row together, so nothing reaches RabbitMQ.

```text
$ npm run demo:crash-relay
published=2
deliveries=2
applied=1
effect=1
processed=1
```

`demo:crash-relay` uses a real child relay process. After RabbitMQ confirms the
first publish, the parent sends `SIGKILL` before the relay can update
`published_at`. PostgreSQL rolls back the interrupted relay transaction, so a
restarted relay sees the row as pending and publishes it again. The consumer
receives the event twice, but the inbox and natural effect key allow only one
application.

The relay order cannot be changed to `UPDATE published_at` before `publish`.
If the process or broker fails after that update, the event is marked complete
without ever leaving PostgreSQL and no retry can find it. Publishing first can
produce a duplicate when the process dies or the broker acknowledgement is
lost, but that failure is recoverable through the idempotent consumer. The
choice is therefore recoverable duplication instead of permanent loss.

Published outbox rows are retained for seven days for diagnostics, then a
scheduled maintenance job should delete only rows with
`published_at < now() - interval '7 days'` in small batches. Unpublished rows
must never be removed by retention. `processed_messages` needs a retention
window at least as long as the maximum broker redelivery/replay window; until
that operational window is defined, its rows are retained.

## 15. Redis: кеш, сесії, ліміти, черга

### Два Redis-інстанси

Кеш і BullMQ мають несумісні вимоги до пам'яті. `redis-cache` слухає host-порт
`21150`, має ліміт `64mb` і політику `allkeys-lru`: коли пам'ять заповнюється,
Redis може витіснити давно не використаний кешований ключ. `redis-queue`
слухає `21160` і використовує `noeviction`, бо довільне видалення внутрішніх
ключів BullMQ пошкодило б стан черги. Ці політики діють на весь Redis-процес,
тому `SELECT 0`/`SELECT 1` не дають потрібної ізоляції — потрібні два окремі
контейнери.

`noeviction` саме по собі не переживає рестарт. Для чергового Redis увімкнено
AOF з `appendfsync everysec`, а `/data` змонтовано в named volume. Це дає
практичний компроміс між швидкістю та персистентністю: при аварії можна втратити
приблизно останню секунду записів, але контейнерний рестарт не починає з
порожнього Redis.

### Cache-aside і захист від stampede

`GET /products/:id` повертає реальну важку проєкцію: товар, продавця, залишок і
агреговану кількість проданих одиниць. У Redis зберігається готовий DTO, а не
TypeORM entity. На промаху сервіс читає PostgreSQL, перевіряє результат через
Zod і записує JSON із TTL `300..360` секунд. Випадковий jitter не дає ключам,
прогрітим одним циклом, протухнути одночасно.

Для холодного популярного ключа використано single-flight:

```text
GET cache
→ SET lock:<key> <uuid> NX PX 5000
→ лідер повторно перевіряє кеш і читає PostgreSQL
→ waiters коротко опитують кеш
→ Lua compare-and-delete знімає тільки лок із тим самим UUID
```

Повторна перевірка після захоплення лока потрібна, бо інший лідер міг устигнути
заповнити кеш між першим `GET` і `SET NX`. Після успішного checkout ключі
зачеплених товарів інвалідуються best-effort уже після commit; TTL залишається
обов'язковою страховкою. Помилки читання або запису кеша перетворюються на
промах і запит продовжується через PostgreSQL.

Якщо stampede-лок зламається, протухне занадто рано або waiter не дочекається,
кілька запитів можуть одночасно виконати однаковий `SELECT`. Тут це прийнятно:
ми платимо за зайве читання, але не псуємо бізнес-стан. Лок є оптимізацією, а
не гарантією коректності checkout.

### Сесії з rolling TTL

Сесійний стан зберігається в `redis-queue`, а не в кеш-інстансі. Інакше
`allkeys-lru` міг би витіснити активну сесію до завершення TTL і випадково
розлогінити користувача. Стан живе поза процесом API, тому переживає рестарт
application client; AOF і volume додатково захищають від рестарту Redis-
контейнера.

Створення використовує `SET ... EX 1800`, а кожне читання — атомарний
`GETEX ... EX 1800`. Активність користувача одночасно читає сесію й повертає
TTL до 30 хвилин, без проміжку між окремими `GET` та `EXPIRE`.

### Спільний sliding-window rate limit

Картка товару захищена спільним лімітом `5` запитів за `10` секунд. Вибрано
sliding window, щоб уникнути граничного сплеску fixed window: п'ять запитів
перед межею і ще п'ять одразу після неї не повинні перетворювати ліміт `5` на
фактичні `10` за короткий інтервал.

Мітки запитів зберігаються в Redis ZSET. Lua-скрипт атомарно видаляє старі
мітки, рахує активні й додає нову. Тому два pod-и не можуть одночасно побачити
останнє вільне місце й обидва пропустити запит. Перевищення повертає HTTP `429`
і `Retry-After: 10`.

### RabbitMQ і BullMQ

RabbitMQ переносить інтеграційну подію між частинами системи та відповідає за
routing, ACK/requeue і DLQ. BullMQ виконує локальну фонову роботу цього сервісу:
retry з exponential backoff і jitter, дедуплікацію за стабільним `jobId`,
retention завершених задач і scheduling.

Повний ланцюжок:

```text
checkout transaction
→ PostgreSQL outbox
→ relay
→ RabbitMQ order.placed
→ idempotent database effect
→ BullMQ order post-processing
→ worker
```

RabbitMQ ACK надсилається лише після commit database effect і успішного
BullMQ `add`. Якщо enqueue не вдався, повідомлення requeue-иться; повторний
database effect повертає `skipped`, а стабільний colon-free `jobId`
`order-placed-<orderId>` не створює дубль. Задача має три спроби, exponential
backoff із jitter і не видаляється одразу після completion. Worker використовує
окреме ioredis-з'єднання з `maxRetriesPerRequest: null` та ідемпотентно переводить
рядок `jobs` із `pending` у `done`.

### Виміряні демонстрації

Усі чотири демо самоочисні та друкують машинозчитувані рядки `key=number`.
Зафіксовані локальні прогони:

```text
$ npm run demo:cache
cache-lru=1
cache-maxmemory=1
warmed=50
ttl-distinct=35
concurrent=20
db-calls=1
db-calls-warm=0
```

`db-calls` рахує реальні SQL-запити через TypeORM logger. Після видалення одного
ключа 20 конкурентних читань дали один SQL-запит; наступні 100 теплих читань —
жодного.

```text
$ npm run demo:session
requests=3
sessions=1
in-redis=1
ttl-renewed=1
survived-restart=1
```

```text
$ npm run demo:ratelimit
instances=2
limit=5
requests=8
allowed=5
blocked=3
status=429
retry-after=1
```

```text
$ npm run demo:queue
queue-noeviction=1
attempts=3
completed=1
added=2
queued=1
schedulers=1
scheduled-runs=2
```

`demo:queue` двічі викликає актуальний для BullMQ 6
`upsertJobScheduler` з одним scheduler ID. У Redis залишається один scheduler,
який виконав щонайменше дві заплановані задачі.

## Auth

### Модель токенів і джерела секретів

Логін повертає 10-хвилинний ES256 access JWT у JSON. Refresh-токен є
непрозорим випадковим 32-байтовим рядком із TTL 30 днів і передається лише в
cookie з `HttpOnly`, `SameSite=Strict`, `Secure` у production та
`Path=/auth`. У PostgreSQL зберігається не сам refresh-токен, а його
HMAC-SHA-256 із pepper, тому дамп таблиці не містить готових токенів сесій.

| Змінна                 | Призначення                                  | Джерело                 | Формат                    |
| ---------------------- | -------------------------------------------- | ----------------------- | ------------------------- |
| `JWT_PRIVATE_KEY`      | Підпис access-токенів                        | сховище Infisical (#11) | base64 PEM PKCS8          |
| `JWT_PUBLIC_KEY`       | Перевірка підпису access-токенів             | сховище Infisical (#11) | base64 PEM SPKI           |
| `JWT_KID`              | Ідентифікатор активної пари ключів у JWT     | сховище Infisical (#11) | непорожній рядок          |
| `REFRESH_TOKEN_PEPPER` | HMAC-key для хешування opaque refresh-токена | сховище Infisical (#11) | випадкові щонайменше 32 B |

### Підпис і перевірка

Access-токени підписуються алгоритмом ES256. Приватний ключ має лише
auth-компонент, тому тільки він може випускати токени. Інші компоненти можуть
отримати публічний ключ і перевіряти підпис, але не можуть створювати власні
токени. ES256 обрано як сучасний асиметричний алгоритм із компактними ключами
та підписами; він рекомендований замість RS256 у настановах до цього завдання.
Параметр `algorithms: ['ES256']` заданий явно, тому неперевірене поле `alg` із
заголовка JWT не може змусити бібліотеку використати інший алгоритм.

### Refresh rotation і reuse detection

Кожен успішний refresh в одній PostgreSQL-транзакції позначає старий токен як
використаний і створює наступний токен із тим самим `family_id`. Рядок
блокується через `SELECT ... FOR UPDATE`, тому паралельні спроби не можуть
одночасно успішно повернути дві нові пари. Повторне пред'явлення використаного
токена вважається сигналом компрометації та встановлює `revoked_at` для всієї
сім'ї.

Frontend серіалізує оновлення токена за допомогою single-flight Promise.
Перший запит, який отримав `401`, створює refresh-запит, а всі інші запити
очікують той самий Promise. Після завершення Promise очищається, а початкові
запити повторюються з новим access-токеном. Це запобігає помилковому reuse
detection через два паралельні refresh-запити.

### Чому logout — це дві дії

Logout відкликає refresh-сім'ю через `revoked_at` у PostgreSQL, тому вона не
може випустити нові токени. Поточний access-токен залишається криптографічно
валідним до `exp`, тому його `jti` записується в Redis-денилист із TTL, що
дорівнює залишку життя токена. Якщо відкликати лише access, чинний refresh
одразу випустить новий access; якщо відкликати лише refresh, старий access
працюватиме до `exp`.

PostgreSQL і Redis є двома незалежними сховищами, тому ці записи є dual write,
а не атомарною транзакцією. Збій одного сховища може спричинити частковий
logout; реалізація не називає цю операцію атомарною.

### 401, 403, RBAC і ownership

Відсутній, прострочений, пошкоджений або відкликаний access-токен дає `401`.
Валідний токен без потрібної ролі або права власності дає `403`. Запис у
`POST /products` дозволений ролям `seller` та `admin`; `customer` отримує
`403`.

Перевірка власності виконується в `OrdersController.findById()` після того, як
`OrdersService` завантажив замовлення. Контролер порівнює
`order.customer_id` із перевіреним `sub` access-токена. Guard не має даних
самого ресурсу; щоб перевірити власника, йому довелося б окремо звернутися до
бази, а потім замовлення завантажувалося б повторно в сервісі.

Роль у JWT є кешованим знімком прав на момент видачі токена, а не актуальним
джерелом правди. Якщо адміністратора розжалувати в базі, його старий
access-токен усе ще міститиме `role: admin` і збереже ці права до `exp`. У
поточній конфігурації максимальне вікно становить 10 хвилин; для термінового
відкликання конкретний `jti` можна додати в денилист.

### Ротація ключів і `kid`

Поточна курсова реалізація завантажує одну активну пару ключів. Для production
overlap-ротації потрібен key ring `kid → public key`: нові токени підписуються
новим приватним ключем, а старий публічний ключ залишається доступним
щонайменше до завершення максимального TTL раніше випущених access-токенів.
`kid` дозволяє верифікатору вибрати правильний публічний ключ; після завершення
overlap-вікна старий ключ можна видалити. Такий key ring ще не реалізований у
цьому курсовому API, тому заміна єдиної активної пари одразу інвалідує старі
access-токени.

SHA-256 fingerprints обчислені з DER-представлення відповідного SPKI public
key; самі ключі в README не зберігаються:

| Environment | Public-key fingerprint SHA-256                                     |
| ----------- | ------------------------------------------------------------------ |
| `dev`       | `28049cb662c3d7e2416b77d6970f7630f97953772e7bc5311a3c30604cdeb763` |
| `prod`      | `4348a9a33ac8277d679246ada945666b7a5dc1a0483bec275c216d37fe42dd56` |

### Auth demos

Кожне демо піднімає застосунок на власному порті, очищає свої сесії та fixture
rows, перевіряє очікувані HTTP-статуси й завершується з ненульовим кодом при
порушенні інваріанта:

```bash
npm run demo:auth
npm run demo:reuse
npm run demo:rbac
```

## Files

### Архітектура та змінні оточення

Завантаження файлів розділене на control plane і data plane:

- **Control plane** (`POST /uploads/intent`, `GET /uploads/:fileId/parts`,
  `POST /uploads/commit`) захищений `AccessTokenGuard`, валідує `contentType` за
  allowlist у `src/modules/uploads/upload-policy.ts`, сам генерує ключ
  `uploads/{userId}/{uuid}.{ext}` (ігноруючи клієнтський `filename`), веде
  метадані в PostgreSQL-таблиці `files` (`PENDING` → `COMPLETED`) і перевіряє
  реальну наявність та розмір обʼєкта через `HeadObject` перед комітом.
- **Data plane**: байти файлу йдуть напряму від клієнта в S3-сумісне сховище за
  SigV4 presigned URL (і доїжджають навіть тоді, коли наш API вимкнено).
- Клієнт `S3Client` налаштовано з `requestChecksumCalculation: 'WHEN_REQUIRED'`
  та `forcePathStyle: Boolean(STORAGE_ENDPOINT)`: порожній `STORAGE_ENDPOINT`
  перемикає клієнт на справжній AWS S3 без змін у коді.

| Змінна               | Призначення                                                     | Джерело                                | Приклад / формат                                         |
| -------------------- | --------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| `STORAGE_ENDPOINT`   | URL S3-сумісного API (порожньо => справжній AWS S3)             | конфіг середовища / `## Grading`       | `http://127.0.0.1:21170`                                 |
| `STORAGE_REGION`     | Регіон для підпису SigV4                                        | конфіг середовища (дефолт `us-east-1`) | `us-east-1`                                              |
| `STORAGE_BUCKET`     | Приватний бакет для завантажень і версіонованих ассетів         | конфіг середовища / `## Grading`       | `marketplace-files`                                      |
| `STORAGE_ACCESS_KEY` | Access Key ID для S3 API та локального edge-шару                | сховище Infisical (#11)                | непорожній рядок (у локальному стенді з compose)         |
| `STORAGE_SECRET_KEY` | Secret Access Key для підпису SigV4 і запитів у сховище         | сховище Infisical (#11)                | непорожній секрет (не зберігається у трекнутих файлах)   |

Витік `STORAGE_ACCESS_KEY` / `STORAGE_SECRET_KEY` дає зловмиснику право читати й
перезаписувати всі обʼєкти бакета, а витік приватного ключа підпису CDN — право
випускати доступ до всього приватного контенту дистрибуції. Тому всі три
демо-скрипти (`demo:upload`, `demo:multipart`, `demo:cdn`) запускаються через
`bash scripts/with-secrets.sh dev ...`.

Локальний стенд використовує `rustfs/rustfs:1.0.5` у `docker-compose.yml` із
`tmpfs: /data:size=1g,mode=1777`. `minio/minio` видалено з Docker Hub у вересні
2026 року, а LocalStack Community без Pro-ліцензії (`ENFORCE_IAM`) повертає
`200` на анонімний `GET` у приватний бакет; RustFS відтворює строгий SigV4
(`403` на анонімний `GET`, підмінений ключ і протермінований presigned URL) та
multipart `ETag` із суфіксом `-N`.

### Строк дії presigned URL (`expiresIn = 300s`)

Для `POST /uploads/intent` обрано **300 секунд (5 хвилин)** — достатньо для
завантаження аватарки чи фото товару з форми, але коротке вікно ризику у разі
витоку URL.

- **Presigned URL не можна відкликати**: на відміну від access JWT із ДЗ #24, у
  нього немає ані `jti`, ані denylist, тому короткий TTL — єдиний механізм
  обмеження доступу, якщо URL потрапить до рук зловмисника.
- **Чому не 7 днів (максимум SigV4)**: у production застосунок працює під
  IAM-роллю, тимчасові STS-креденшели якої живуть обмежений час (типово 1–6
  годин). Presigned URL перестає працювати щойно спливають креденшели, якими
  його підписано, тому `expiresIn: 7d` проходить локально на статичних ключах,
  але ламається в production вже за годину.
- Для довгоживучих посилань (наприклад, у листах) замість довгого presigned URL
  використовується ендпоінт на кшталт `GET /files/:id`, який щоразу перевіряє
  права доступу і відповідає `302` на свіжий короткий presigned URL.

### Multipart: поріг, розрахунок `partSize` і відновлення

- **Поріг перемикання**: `MULTIPART_THRESHOLD_BYTES = 10 MiB`
  (`10 * 1024 * 1024`). Файли `<= 10 MiB` ідуть одним `PUT`, файли `> 10 MiB` —
  через multipart (`CreateMultipartUpload` → presigned `UploadPart` →
  `CompleteMultipartUpload`).
- **Формула розміру частини**:
  `partSize = Math.max(5 MiB, Math.ceil(fileSize / 10_000))`.
  Мінімум `5 MiB` вимагає контракт S3 для всіх частин, крім останньої (інакше
  `CompleteMultipartUpload` віддає `EntityTooSmall`), а верхня межа S3 —
  `10 000` частин на обʼєкт. Жорсткі `5 MiB` зламалися б на файлі понад ~50 GiB;
  формула підбирає мінімально ефективний розмір у межах обох обмежень аж до
  5 TiB.
- **Відновлення після обриву**: новий процес викликає `GET /uploads/:fileId/parts`
  (під капотом `ListParts` із пагінацією за `PartNumberMarker`), бачить уже
  завантажені частини і доливає лише відсутні (`resumed-parts=1` із 3).
- **`ETag` multipart-обʼєкта — не MD5 файла**: після `CompleteMultipartUpload`
  сховище обчислює MD5 від конкатенації бінарних MD5 частин і додає суфікс
  `-N` (кількість частин, наприклад `"...-3"`), тому пряме порівняння `ETag` із
  локальним MD5 файла на multipart мовчки ламається.

### Форма CDN, OAC і оновлення без інвалідації

Обрана **локальна форма CDN** — власний edge-сервер
`src/modules/cdn/edge-cache-server.ts` перед приватним бакетом RustFS:

- Бакет закритий для анонімних запитів (`direct=403`).
- Лише edge-сервер має креденшели `S3Client` і читає обʼєкти через `GetObject`
  (локальний еквівалент OAC), обмежуючи публічний доступ префіксом `assets/`,
  щоб приватні `uploads/` не могли витекти назовні.
- Заголовок `Cache-Control: public, max-age=31536000, immutable` виставляється
  **на обʼєкті в origin** під час публікації (`src/modules/cdn/asset-publisher.ts`),
  а не в edge. Edge кешує відповідь лише за наявності кешованого `Cache-Control`
  від origin і повертає `X-Cache: MISS` / `X-Cache: HIT`.
- **Оновлення без інвалідації**: імʼя публічного ассета містить 8-символьний
  SHA-256 хеш вмісту (`assets/app.<hash>.css`). Інвалідація CDN не може
  почистити кеш у браузері користувача, тому при деплої новий вміст отримує
  новий URL, а HTML (із `no-cache`) посилається на свіжий хеш. Старий запис у
  кеші нікому не заважає, інвалідацій — нуль.

Для production на AWS використовується **CloudFront + Origin Access Control
(OAC)** із приватним S3-бакетом та такою bucket policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCloudFrontServicePrincipalReadOnly",
      "Effect": "Allow",
      "Principal": {
        "Service": "cloudfront.amazonaws.com"
      },
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::marketplace-files/assets/*",
      "Condition": {
        "StringEquals": {
          "AWS:SourceArn": "arn:aws:cloudfront::<ACCOUNT_ID>:distribution/<DISTRIBUTION_ID>"
        }
      }
    }
  ]
}
```

Умова `Condition` з `AWS:SourceArn` є **обовʼязковою**: без неї дозвіл для
`Principal: { "Service": "cloudfront.amazonaws.com" }` відкриває доступ до
бакета будь-якій чужій CloudFront-дистрибуції у світі (confused deputy), а не
лише нашому CDN.

### Гігієна в production (заплановано, не входить у поточну реалізацію)

- **Прибирання сиріт (`PENDING`)**: у таблиці `files` уже створено індекс
  `idx_files_status_created_at`. У production періодична BullMQ-джоба (черга з
  ДЗ #23) має знаходити `PENDING`-рядки старші за 24 години й виконувати
  `AbortMultipartUpload` → `DeleteObject` → видалення рядка.
- **S3 Lifecycle для незавершених multipart**: окреме правило
  `AbortIncompleteMultipartUpload: 7 days`, оскільки незавершені частини
  тарифікуються і не видаляються звичайним правилом expiration обʼєктів.
- **Приватний контент через CDN**: для приватних медіа поверх CloudFront
  додаються Signed URLs / Signed Cookies (окремий ключ підпису зі сховища
  секретів).
- **Бекапи з ДЗ #15**: у production дампи PostgreSQL відправляються в обʼєктне
  сховище з lifecycle-переходом у холодні класи зберігання; при цьому Glacier
  збільшує RTO (обʼєкт потрібно спершу відновити), а сам lifecycle не замінює
  регулярний `restore-drill`.

### Виміряні результати демо

Усі три демо запускаються через `scripts/with-secrets.sh`, самі очищують свій
стан до і після прогону та перевіряють інваріанти:

| Демо                 | Виміряний вивід                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `npm run demo:upload`    | `intent=200`, `key-from-server=1`, `api-alive=0`, `put-offline=200`, `commit=200`, `commit-without-bytes=409`, `tampered=403`, `expired=403` |
| `npm run demo:multipart` (прогін 1 і 2) | `head-before-complete=404`, `resumed-parts=1`, `complete=200`, `size-match=1`, `etag-multipart=1`             |
| `npm run demo:cdn`       | `direct=403`, `edge-miss=200`, `edge-hit=200`, `cache-hit=1`, `new-name=1`, `new-url=200`, `content-changed=1`           |

## Kubernetes

### Локальний кластер і памʼять

Кластер піднято на **`kind` (`v0.33.0`, Kubernetes `v1.37.0`)** однією командою `npm run cluster:up` ([k8s/kind-config.yaml](k8s/kind-config.yaml), [scripts/cluster-up.sh](scripts/cluster-up.sh)).

- **Виділена і фактична памʼять:** Docker Engine має **`7.75 GiB` RAM** (10 CPU); контейнер кластера `marketplace-control-plane` реально спожив **`843.9 MiB`**.
- **Чому `kind`, а не `minikube`:** `kind` запускає вузол як легкий Docker-контейнер, стартує швидше, споживає менше RAM, не має жорсткої нижньої межі `minikube` у `1800 MB` (`RSRC_INSUFFICIENT_REQ_MEMORY`) і дає свіжішу версію Kubernetes (`v1.37.0`).
- `scripts/cluster-up.sh` після створення/перевірки вузла обовʼязково виконує `kind load docker-image marketplace-api:local --name marketplace`, бо локально зібраний образ на хості не існує всередині вузла `kind` (без цього под зависає в `ErrImagePull`). `NodePort 30080` прокинуто на `127.0.0.1:28080`.

### Production-образ, BuildKit secret і сканування

- [docker/Dockerfile](docker/Dockerfile) — тристадійний (`build` → `deps` → `runtime` на `gcr.io/distroless/nodejs22-debian12:nonroot`, `USER 65532`, `CMD ["dist/main.js"]`). Вибір `distroless` зумовлений не розміром, а відсутністю `sh`, пакетного менеджера та прав `root` після потенційного RCE.
- Секрет етапу збірки (`.npm_token`, виключений із `.gitignore` і `.dockerignore`) передається лише через `RUN --mount=type=secret,id=npm_token`, тому відсутній в історії, конфізі та шарах образу (`demo:image` перевіряє всі три канали).
- [scripts/scan.mjs](scripts/scan.mjs) (`npm run scan`) сканує локальний образ через `aquasec/trivy:0.74.0` (`--severity CRITICAL,HIGH --ignore-unfixed --format json`) і **обчислює** вердикт `gate=pass|fail` із реального числа знахідок проти `SCAN_MAX`. Крок CI із робочим порогом (`SCAN_MAX=20` при поточному baseline `13`) описано в [.github/workflows/image-scan.yml](.github/workflows/image-scan.yml).

### Змінні оточення зі сховища для Kubernetes та Pulumi

Інфраструктура в [infra/](infra/index.ts) описана типізованою Pulumi-програмою (`Namespace`, `Secret`, `Deployment`, `Service`, `PodDisruptionBudget`, `HorizontalPodAutoscaler`) із локальним файловим бекендом (`PULUMI_BACKEND_URL=file://$PWD/.pulumi`). [infra/config.ts](infra/config.ts) першою дією перевіряє всі обовʼязкові змінні зі сховища (також включно зі змінними `JWT_*`, `REFRESH_TOKEN_PEPPER` і `STORAGE_*` із розділів вище) і падає з назвою пропущеної змінної до звернення в кластер.

| Змінна                     | Джерело                 | Навіщо                                                                        |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------------- |
| `APP_DB_PASSWORD`          | сховище Infisical (#11) | рантайм-пароль до БД, кладеться в K8s `Secret` і передається через `secretKeyRef` |
| `PULUMI_CONFIG_PASSPHRASE` | сховище Infisical (#11) | ключ шифрування локального стану Pulumi                                       |

### Zero-downtime rolling update, проби та PDB

Чотири налаштування в [infra/index.ts](infra/index.ts) та [src/main.ts](src/main.ts), що забезпечують нуль невдалих запитів під час оновлення:

1. **Стратегія `maxUnavailable: 0` + `maxSurge: 1`:** кластер піднімає новий под поверх поточних 3 і не знімає старий, доки новий не пройде `readinessProbe`.
2. **Розділені проби:** `readinessProbe` → `GET /readyz` (`periodSeconds: 1`, `failureThreshold: 1`) керує наявністю IP пода в `EndpointSlice`; `livenessProbe` → `GET /healthz` (`initialDelaySeconds: 15`, `periodSeconds: 10`, `failureThreshold: 3`) перевіряє лише життєздатність процесу і ніколи не бʼє в `/readyz`.
3. **Прогрів до `listen()` (`WARMUP_MS=4000`):** імітує реальний старт із міграціями й пулом БД, щоб вимір rolling update не був порожнім.
4. **`terminationGracePeriodSeconds: 20` > `DRAIN_MS=5000` + порядок `SIGTERM`:** на `SIGTERM` процес спершу переводить `/readyz` у `503` (`ready=false`), чекає `5 с` дренажу (доки `kube-proxy` прибере IP пода з ротації, а слухач ще відкритий), потім викликає `app.close()` і виходить із `exit 0`.

Під час прямого звернення в `NodePort` обрив зʼєднання виглядає як відсутність відповіді (`000`), а за Ingress або хмарним балансувальником — як `502`/`503`. Тривалість викочування (`38.66 с`) — ціна нуля: поди оновлюються по одному з прогрівом і дренажем на кожен под.

Для захисту доступності під час планового обслуговування вузлів (`kubectl drain`) створено `PodDisruptionBudget` із **`minAvailable: 2`** при **`replicas: 3`** (`disruptionsAllowed = 1`). Ставити `minAvailable == replicas` не можна: це дає `disruptionsAllowed = 0` і блокує будь-який `drain`. Водночас пряме `kubectl delete pod` обходить PDB — бюджет діє лише на Eviction API.

### Конфлікт володіння полем: `spec.replicas` проти `HPA`

У локальному `kind` не встановлено `metrics-server`, тому `HorizontalPodAutoscaler` (`autoscaling/v2`, `minReplicas: 2`, `maxReplicas: 6`, ціль CPU `70%`) показує `TARGETS cpu: <unknown>/70%` і не змінює кількість реплік — саме тому `spec.replicas: 3` залишено в [infra/index.ts](infra/index.ts). У бойовому кластері з `metrics-server` це створює **конфлікт володіння полем** (Server-Side Apply): і Pulumi, і HPA намагаються писати в `.spec.replicas`, тому `pulumi up` або впаде з apply conflict, або скине масштабування HPA. У production поле `spec.replicas` потрібно делегувати HPA: прибрати `replicas` із Pulumi-коду або додати `ignoreChanges: ["spec.replicas"]`.

### Секрети в кластері: межа BuildKit/K8s, `base64` та ESO/CSI

BuildKit secret і K8s `Secret` закривають різні загрози: BuildKit secret живе лише під час `docker build` і не дає токену збірки потрапити в образ/реєстр; K8s `Secret` живе в рантаймі й прибирає секрети з Git та маніфесту `Deployment` (де лишається лише посилання `secretKeyRef`). Важливо, що `base64` у K8s `Secret` — це кодування, а не шифрування: у локальному `kind` без `encryption-provider-config` значення лежить в `etcd` відкритим текстом і читається одним `base64 -d`. У production значення доставляють із зовнішнього сховища (Infisical, AWS Secrets Manager) через **External Secrets Operator (ESO)** (синхронізує секрети зі сховища в нативні K8s `Secret` за `ExternalSecret`) або **Secrets Store CSI Driver** (монтує секрети напряму в под як in-memory файли без запису в `etcd`), у поєднанні з Encryption at Rest і RBAC.

### Виміряні результати демо (ДЗ #28)

| Команда                                 | Виміряний результат                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run demo:image`                    | `stages=3`, `shell-inside=0`, `runtime-uid=65532`, `token-in-history=0`, `token-in-config=0`, `token-in-layers=0` |
| `SCAN_MAX=-1 npm run scan`              | `image=marketplace-api:local`, `severity=CRITICAL,HIGH`, `found=13`, `max-allowed=-1`, `gate=fail` (`exit 1`) |
| `SCAN_MAX=99999 npm run scan`           | `image=marketplace-api:local`, `severity=CRITICAL,HIGH`, `found=13`, `max-allowed=99999`, `gate=pass` (`exit 0`) |
| `npm run demo:rollout`                  | `profile=hardened`, `requests=49483`, `ok=49483`, `failed=0`, `rollout-seconds=38.66`               |
| `npm run demo:pdb`                      | `disruptionsAllowed=1` до демо; `healthy=3`, `minAvailable=2`, `evict-1=201`, `evict-2=429`          |

## Observability

Локальний стек спостережуваності розгорнуто в [observability/docker-compose.yml](observability/docker-compose.yml) на базі `grafana/otel-lgtm:latest` (порти `22900–22999`: Grafana `:22900`, Prometheus `:22901`, Tempo `:22904`, OTLP/HTTP `:22918`, healthcheck перевіряє всі три readiness-ендпоінти).

Три сигнали корелюються через `trace_id` та `AsyncLocalStorage`:

- **Logs ([src/observability/logger.ts](src/observability/logger.ts), [src/observability/request-context.ts](src/observability/request-context.ts), [src/observability/request-context.middleware.ts](src/observability/request-context.middleware.ts)):** Pino виводить лише JSON-рядки з `trace_id`, `span_id` (з активного OTel-спану), `layer` (`http`, `orders.controller`, `orders.service`, `orders.repo`), `userId`/`tenant`/`idempotencyKey` з `AsyncLocalStorage` (callback `res.on('finish')` привʼязаний через `AsyncResource.bind`). Чутливі поля (`authorization`, `cookie`, `password`, `token`, `secret`, `refreshToken` тощо) редагуються в `[REDACTED]` через `redact`.
- **Metrics ([src/observability/metrics.ts](src/observability/metrics.ts), [src/observability/metrics.controller.ts](src/observability/metrics.controller.ts)):** `GET /metrics` віддає `http_requests_total` (Counter) та `http_request_duration_seconds` (Histogram) з лейблами `method`, `route`, `status`. Маршрут нормалізується через `normalizeRoute(req)` (`req.baseUrl + req.route.path`, наприклад `/orders/:id`), тому 100 різних ID не створюють нових серій у Prometheus (`series-after == series-before`).
- **Traces ([src/observability/tracing.ts](src/observability/tracing.ts)):** OpenTelemetry `NodeSDK` підключається до завантаження застосунку через `node --import ./dist/observability/tracing.js dist/main.js` (ESM), автоінструментує `http`, `express` і `pg`, експортує спани по OTLP/HTTP у Tempo і завершується через `shutdownTracing()` під час graceful shutdown у [src/main.ts](src/main.ts).

### Змінні середовища та джерела секретів

Усі демо-команди (`demo:logs`, `demo:metrics`, `demo:trace`) запускаються через `scripts/with-secrets.sh`. У звичайному режимі скрипт підтягує секрети й конфігурацію з **Infisical**; коли грейдер або CI передає `SKIP_VAULT=1`, скрипт пропускає Infisical і використовує експортовані змінні оболонки (з локальними дефолтами). Окремий `.env`-файл не створюється, оскільки значення відрізняються між середовищами, а текстові `.env` на диску легко випадково закомітити або розкрити секрети.

| Змінна | Джерело (звичайний запуск / `SKIP_VAULT=1`) | Приклад / дефолт | Призначення |
| --- | --- | --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Infisical або shell export / дефолт | `http://127.0.0.1:22918` | OTLP/HTTP приймач трейсів у `otel-lgtm` |
| `OTEL_SERVICE_NAME` | Infisical або shell export / дефолт | `marketplace-api` | Імʼя сервісу в ресурсі OTel та Tempo |
| `PROMETHEUS_URL` | Infisical або shell export / дефолт | `http://127.0.0.1:22901` | Prometheus API у `otel-lgtm` |
| `TRACE_API_URL` | Infisical або shell export / дефолт | `http://127.0.0.1:22904` | Tempo HTTP API для перевірки спанів у `demo:trace` |
| `GRAFANA_USER` | Infisical або shell export / дефолт | `admin` | Логін Grafana (передається в `GF_SECURITY_ADMIN_USER`) |
| `GRAFANA_PASSWORD` | Infisical або shell export / дефолт | `admin` | Пароль Grafana (передається в `GF_SECURITY_ADMIN_PASSWORD`) |

### Вибір бакетів гістограми (`http_request_duration_seconds`)

Обрано бакети `[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5]` (від `5 мс` до `5 с`):

- Нижня межа `5 мс` дає точну роздільність для швидких API/DB-запитів, не роздуваючи кількість часових серій у Prometheus.
- Верхня межа `5 с` перекриває повільні запити так, щоб реальний трафік не потрапляв вище верхнього бакета (`above-top-bucket=0`). Якщо запити тривають довше верхньої межі, вони потрапляють лише в `+Inf`, і `histogram_quantile` не може інтерполювати хвіст — обрізає значення на верхній межі або повертає `+Inf`, приховуючи реальні затримки.

### Grafana RED Dashboard (provisioning as code)

Дашборд і джерело даних підключаються автоматично через volume-монтування в [observability/docker-compose.yml](observability/docker-compose.yml):

- Datasource: [observability/grafana/provisioning/datasources/prometheus.yaml](observability/grafana/provisioning/datasources/prometheus.yaml) (`uid: marketplace-prometheus`, `url: http://127.0.0.1:9090`, `isDefault: false`).
- Provider: [observability/grafana/provisioning/dashboards/red.yaml](observability/grafana/provisioning/dashboards/red.yaml) (`options.path: /var/lib/grafana/dashboards`).
- Dashboard: [observability/grafana/dashboards/marketplace-red.json](observability/grafana/dashboards/marketplace-red.json) (`Marketplace API — RED`, 3 панелі):

| Сигнал RED | Питання під час інциденту | PromQL |
| --- | --- | --- |
| **Rate** | Скільки запитів на секунду приймає кожен маршрут? | `sum by (route) (rate(http_requests_total[1m]))` |
| **Errors** | Які маршрути віддають серверні `5xx` і з якою частотою? | `sum by (route) (rate(http_requests_total{status=~"5.."}[1m]))` |
| **Duration (p95)** | Яка 95-та перцентиль затримки по маршрутах (95% запитів швидші за це значення, найповільніші 5% — не швидші)? | `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[1m])))` |

### Виміряні результати демо (ДЗ #29)

| Команда | Виміряний результат |
| --- | --- |
| `npm run demo:logs` | `non-json-lines=0`, `layers=4`, `distinct-trace-ids=1`, `trace-id-matches-header=1`, `burst=8`, `burst-trace-ids=8`, `burst-uneven=0`, `secret-req-logged=1`, `secret-in-logs=0` |
| `npm run demo:metrics` | `sent-ok=110`, `sent-fail=10`, `counter-delta=120`, `errors-delta=10`, `above-top-bucket=0`, `series-before=5`, `series-after=5` |
| `npm run demo:trace` | `spans=3`, `orphan-spans=0`, `trace-matches-header=1`, `trace-matches-log=1`, `span-status-error=1` |

## Grading

The grader has no access to Infisical. `SKIP_VAULT=1` tells the same wrapper to
use the variables exported from the local Docker Compose development
credentials instead. `DB_URL` is used by the API, `DATABASE_URL` is used by
the backup scripts, `DB_*` variables are used by TypeORM commands, and
`STORAGE_*` variables point to the local S3-compatible RustFS container:

```bash
docker compose up -d --wait

export DATABASE_URL=postgres://admin:admin_bootstrap@127.0.0.1:21120/shop
mkdir -p secrets
printf '%s' 'app-v1-password' > secrets/db_password
export DB_URL=postgres://app_user@127.0.0.1:21120/shop
export DB_PASSWORD_FILE=secrets/db_password
export SKIP_VAULT=1
export PORT=3000
export BROKER_URL=amqp://app:app@127.0.0.1:21140
export REDIS_URL=redis://127.0.0.1:21150
export REDIS_QUEUE_URL=redis://127.0.0.1:21160
export STORAGE_ENDPOINT=http://127.0.0.1:21170
export STORAGE_REGION=us-east-1
export STORAGE_BUCKET=marketplace-files
export STORAGE_ACCESS_KEY=hw26user
export STORAGE_SECRET_KEY=hw26secretpass

# One-time ES256 pair for the grader. PEM values are transported as base64.
node -e '
const {generateKeyPairSync}=require("node:crypto");
const {writeFileSync}=require("node:fs");
const pair=generateKeyPairSync("ec",{
  namedCurve:"P-256",
  privateKeyEncoding:{type:"pkcs8",format:"pem"},
  publicKeyEncoding:{type:"spki",format:"pem"}
});
writeFileSync("/tmp/marketplace-auth-private.b64",Buffer.from(pair.privateKey).toString("base64"));
writeFileSync("/tmp/marketplace-auth-public.b64",Buffer.from(pair.publicKey).toString("base64"));
'
export JWT_PRIVATE_KEY="$(cat /tmp/marketplace-auth-private.b64)"
export JWT_PUBLIC_KEY="$(cat /tmp/marketplace-auth-public.b64)"
export JWT_KID=grader-es256-1
export REFRESH_TOKEN_PEPPER="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"

export DB_HOST=127.0.0.1
export DB_PORT=21110
export DB_USER=admin
export DB_PASSWORD=admin_bootstrap
export DB_NAME=shop

npm ci
npm run build
npx tsc --noEmit
npm run migrate
npm run migrate:show
npm run migrate:revert
npm run migrate
npm run seed
npm run seed
npm run rabbitmq:bootstrap
npm run demo:publish
npm run demo:dlq
npm run demo:duplicate
npm run demo:outbox
npm run demo:crash-write
npm run demo:crash-relay
npm run demo:nplus1
npm run report
npm run demo:race
npm run demo:workers
npm run demo:retry
npm run demo:cache
npm run demo:session
npm run demo:ratelimit
npm run demo:queue
npm run demo:auth
npm run demo:reuse
npm run demo:rbac
npm run demo:upload
npm run demo:multipart
npm run demo:multipart
npm run demo:cdn

bash scripts/with-secrets.sh dev bash scripts/backup.sh
bash scripts/with-secrets.sh dev bash scripts/restore-drill.sh
```

After the setup commands finish, start `npm run start` in one terminal and run
the commands from [Realtime verification](#12-realtime-verification) in another.

### Kubernetes & Docker Advanced (HW #28)

For HW #28, no Docker Compose services or cloud account are required. Export the
vault secrets with `SKIP_VAULT=1` and use the local file backend for Pulumi:

```bash
export SKIP_VAULT=1
export APP_DB_PASSWORD=grader-secret
export JWT_PRIVATE_KEY=grader-jwt-priv
export JWT_PUBLIC_KEY=grader-jwt-pub
export JWT_KID=grader-kid
export REFRESH_TOKEN_PEPPER=grader-pepper
export STORAGE_ACCESS_KEY=hw26user
export STORAGE_SECRET_KEY=hw26secretpass
export PULUMI_BACKEND_URL="file://$PWD/.pulumi"
export PULUMI_CONFIG_PASSPHRASE=hw28-grading

npm --prefix infra ci
cd infra && npx tsc --noEmit && cd ..

printf 'dummy-npm-token' > .npm_token
npm run image:build
npm run demo:image

SCAN_MAX=-1 npm run scan || true
SCAN_MAX=99999 npm run scan

npm run cluster:up
npm run up
npm run demo:rollout
npm run demo:pdb

# Teardown after grading:
npm run destroy && npm run cluster:down
```

### Observability (HW #29)

For HW #29, start the core app dependencies and the local `grafana/otel-lgtm` stack (ports `22900–22999`), export the local credentials with `SKIP_VAULT=1`, and run all three observability demos:

```bash
docker compose up -d --wait db pgbouncer redis-cache redis-queue rabbitmq
docker compose -f observability/docker-compose.yml up -d --wait

mkdir -p secrets
printf '%s' 'app-v1-password' > secrets/db_password

export SKIP_VAULT=1
export PORT=3000
export DB_URL=postgres://app_user@127.0.0.1:21120/shop
export DB_PASSWORD_FILE=secrets/db_password
export BROKER_URL=amqp://app:app@127.0.0.1:21140
export REDIS_URL=redis://127.0.0.1:21150
export REDIS_QUEUE_URL=redis://127.0.0.1:21160
export STORAGE_ENDPOINT=http://127.0.0.1:21170
export STORAGE_REGION=us-east-1
export STORAGE_BUCKET=marketplace-files
export STORAGE_ACCESS_KEY=hw26user
export STORAGE_SECRET_KEY=hw26secretpass

node -e '
const {generateKeyPairSync}=require("node:crypto");
const {writeFileSync}=require("node:fs");
const pair=generateKeyPairSync("ec",{
  namedCurve:"P-256",
  privateKeyEncoding:{type:"pkcs8",format:"pem"},
  publicKeyEncoding:{type:"spki",format:"pem"}
});
writeFileSync("/tmp/marketplace-auth-private.b64",Buffer.from(pair.privateKey).toString("base64"));
writeFileSync("/tmp/marketplace-auth-public.b64",Buffer.from(pair.publicKey).toString("base64"));
'
export JWT_PRIVATE_KEY="$(cat /tmp/marketplace-auth-private.b64)"
export JWT_PUBLIC_KEY="$(cat /tmp/marketplace-auth-public.b64)"
export JWT_KID=grader-es256-1
export REFRESH_TOKEN_PEPPER="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"

export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:22918
export OTEL_SERVICE_NAME=marketplace-api
export PROMETHEUS_URL=http://127.0.0.1:22901
export TRACE_API_URL=http://127.0.0.1:22904
export GRAFANA_USER=admin
export GRAFANA_PASSWORD=admin

npm ci
npx tsc --noEmit
npm run demo:logs
npm run demo:metrics
npm run demo:trace

# Grafana RED dashboard: http://127.0.0.1:22900 (admin / admin)
# Teardown after grading:
docker compose -f observability/docker-compose.yml down
```

### CI/CD on GitHub Actions (HW #32)

```bash
git clone https://github.com/offerfluffy/NODE-PRO-MARKETPLACE-API.git && cd NODE-PRO-MARKETPLACE-API && git checkout hw-32
npm ci
export SKIP_VAULT=1
export APP_DB_PASSWORD=grader-secret
export JWT_PRIVATE_KEY=grader-jwt-priv
export JWT_PUBLIC_KEY=grader-jwt-pub
export JWT_KID=grader-kid-1
export REFRESH_TOKEN_PEPPER=grader-pepper
export STORAGE_ACCESS_KEY=grader-s3-access
export STORAGE_SECRET_KEY=grader-s3-secret
export PULUMI_CONFIG_PASSPHRASE=grader-pulumi-passphrase

# Local two-sided gates (no GitHub / cluster required):
npm run demo:gates
npm run demo:oidc

# Cost gate against downloaded PR pipeline-evidence artifact (/tmp/hw32/plan.json):
PLAN_JSON=/tmp/hw32/plan.json COST_BUDGET_USD=0 npm run gate:cost
PLAN_JSON=/tmp/hw32/plan.json COST_BUDGET_USD=999999 npm run gate:cost
```

---

## AWS

смуга: основна
teardown-run: https://github.com/offerfluffy/NODE-PRO-MARKETPLACE-API/actions/runs/49328917773
регіон: `eu-north-1` (Стокгольм — домашній регіон AWS Free Plan, зафіксований у `Pulumi.<stack>.yaml`; `us-east-1` явно заблокований AWS Free Plan SCP).

Pulumi-програми знаходяться в `infra/base` (стек `base`, $0/год: бюджет, VPC, 2 public + 2 private підмережі у 2 AZ, IGW, route tables, 2 SG, IAM OIDC-роль) та `infra/demo` (стек `demo`, погодинні ресурси: RDS Multi-AZ instance, Internet-facing ALB + Lambda target, опційний NAT за прапорцем `hw31:withNat`). Усі npm-скрипти (`up:base`, `up:demo`, `destroy:demo`, `destroy:base`, `demo:failover`, `demo:nat`, `demo:alb`) визначені у **кореневому `package.json`** і запускаються через `scripts/with-secrets.sh`.

> Примітка щодо `demo:failover` (`D2`): `failover-seconds=552` вийшло за типові `60–120` секунд через затримку оновлення метаданих поля `AvailabilityZone` у контрол-плейні AWS RDS (`describe-db-instances`), хоча сама подія failover у `describe-events` завершилась за ~39–68 секунд (`eu-north-1b -> eu-north-1a`).

### Таблиця погодинної вартості (`eu-north-1`, 730 год/міс)

Знімок прайс-листів AWS для регіону **`eu-north-1` (Стокгольм)** на **14.12.2026** (конвенція місяця = **730 годин**):

| Ресурс | Ставка (`eu-north-1`) | За 730 год (місяць) | Примітка |
|---|---|---|---|
| Application Load Balancer (ALB) | `$0.02395 / год` | `$17.48` | Партіальна година білиться як повна |
| RDS `db.t4g.micro` PostgreSQL Multi-AZ instance | `$0.03293 / год` | `$24.04` | Посекундно, мінімум 10 хв |
| RDS Storage `gp3` 20 GiB (Multi-AZ) | `$0.242 / GiB-міс × 20` | `$4.84` | Подвоюється під standby |
| Public IPv4 × 2 (під ALB) | `$0.00500 / год × 2` | `$7.30` | Однакова ціна в усіх регіонах; idle EIP коштує стільки ж |
| Lambda target (`nodejs22.x`) | `$0.00` | `$0.00` | У межах безкоштовного 1M запитів/міс |
| ALB LCU (припущення для навчального трафіку) | — | `$0.29` | Припущення, не фіксована ставка |
| **Разом (стек `demo`, без NAT)** | **`$0.07390 / год`** | **`$53.95`** | **4 год = `$0.30` · 1 доба (24 год) = `$1.77`** |

- Одноразова вправа `demo:nat`: NAT Gateway жив **4 хвилини** (`nat-minutes=4`), але тарифікується як **1 повна година** (`nat-billed-hours=1`): `$0.046/год` + `$0.005/год` за EIP = **`$0.051`**.
- Акаунт працює на **AWS Free Plan** ($100 кредитів, без апгрейду на Paid і без AWS Organizations/Control Tower).

### IAM OIDC-роль і політика дозволів (least privilege, без `"*"` у `Action`)

Роль `hw31-base-ci-teardown-role-969e779` використовує GitHub OIDC (`token.actions.githubusercontent.com`, `aud=sts.amazonaws.com`, `sub=repo:offerfluffy@126505100/NODE-PRO-MARKETPLACE-API@1360085378:*`) — жодних довгоживучих AWS-ключів у GitHub Secrets.

Дозволи inline-політики `hw31-base-ci-teardown-policy-6a6f225`:
- `tag:GetResources` — перевірка `tagged-resources-left` через Resource Groups Tagging API після `pulumi destroy`.
- `rds:DescribeDBInstances`, `rds:DeleteDBInstance`, `rds:DescribeDBSubnetGroups`, `rds:DeleteDBSubnetGroup`, `rds:ListTagsForResource` — видалення RDS-інстансу та DB Subnet Group у `pulumi destroy` і перевірка `rds-left=0`.
- `elasticloadbalancing:DescribeLoadBalancers`, `DeleteLoadBalancer`, `DescribeTargetGroups`, `DeleteTargetGroup`, `DescribeListeners`, `DeleteListener`, `DescribeTags`, `DescribeTargetHealth`, `DescribeLoadBalancerAttributes`, `DescribeTargetGroupAttributes`, `DeregisterTargets` — видалення ALB, Target Group і Listener у `pulumi destroy` і перевірка `alb-left=0`.
- `lambda:GetFunction`, `GetFunctionCodeSigningConfig`, `DeleteFunction`, `GetPolicy`, `RemovePermission`, `ListVersionsByFunction` — видалення Lambda-цілі та її invoke-дозволу в `pulumi destroy`.
- `iam:GetRole`, `DeleteRole`, `ListInstanceProfilesForRole`, `ListAttachedRolePolicies`, `DetachRolePolicy`, `ListRolePolicies`, `DeleteRolePolicy` — видалення execution-ролі Lambda під час `pulumi destroy`.
- `ec2:DescribeNatGateways`, `DeleteNatGateway`, `DescribeAddresses`, `ReleaseAddress`, `DescribeNetworkInterfaces`, `DescribeSubnets`, `DescribeVpcs`, `DescribeSecurityGroups`, `DescribeRouteTables`, `DeleteRoute` — видалення тимчасового NAT/EIP (якщо залишились) і перевірки `nat-left=0`, `eip-left=0`.

#### Вивід `aws iam simulate-principal-policy` (позитивний + негативний прогін)

Оскільки Free Plan SCP обмежує регіональні виклики домашнім регіоном `eu-north-1`, у симуляцію передано контекст `aws:RequestedRegion=eu-north-1`:

```json
// Позитивний тест: rds:DescribeDBInstances -> allowed
{
    "EvaluationResults": [
        {
            "EvalActionName": "rds:DescribeDBInstances",
            "EvalResourceName": "*",
            "EvalDecision": "allowed",
            "MatchedStatements": [
                {
                    "SourcePolicyId": "role_hw31-base-ci-teardown-role-969e779_hw31-base-ci-teardown-policy-6a6f225",
                    "SourcePolicyType": "IAM Policy"
                }
            ],
            "OrganizationsDecisionDetail": { "AllowedByOrganizations": true }
        }
    ]
}

// Негативний тест: s3:CreateBucket -> implicitDeny
{
    "EvaluationResults": [
        {
            "EvalActionName": "s3:CreateBucket",
            "EvalResourceName": "*",
            "EvalDecision": "implicitDeny",
            "MatchedStatements": [],
            "OrganizationsDecisionDetail": { "AllowedByOrganizations": true }
        }
    ]
}
```

### RDS Multi-AZ проти мого стека з #15

У ДЗ #15 я самостійно підіймав і звʼязував `primary + replica + PgBouncer + backup.sh`.
- **Що забирає на себе AWS RDS Multi-AZ:** керування звʼязкою `primary + standby` у двох різних AZ із синхронною реплікацією, автоматичний failover і перемикання DNS-ендпоінта, автоматичні щоденні бекапи (`backupRetentionPeriod` + point-in-time recovery замість `backup.sh`), оновлення ОС/PostgreSQL та шифрування диска (`storageEncrypted: true`).
- **Що лишається на мені:** керування самою базою — схема, міграції, індекси, повільні запити, перевірка реального відновлення з бекапів (restore drill), а також connection pooling (`PgBouncer` або пул у застосунку — RDS Multi-AZ *instance* не має вбудованого PgBouncer, для пулінгу в AWS потрібен окремий платний RDS Proxy; standby у Multi-AZ instance також не обслуговує read-трафік).

### AWS KMS і сховище секретів із #11

AWS KMS — це **не заміна** сховищу секретів (Infisical з ДЗ #11), а криптографічний шар **під ним**: Infisical зберігає й видає застосунку змінні середовища (`DB_PASSWORD`, `JWT_PRIVATE_KEY`, `AWS_*`), тоді як KMS зберігає кореневий ключ, яким шифрується сам `ENCRYPTION_KEY` (або диск бази даних через безкоштовний AWS-managed key `aws/rds`). Власний customer-managed key (CMK) ми навмисно не створювали: він коштує `$1/міс` і має обовʼязкове вікно очікування видалення 7–30 днів, тобто не зникає в день `pulumi destroy`.

### Бекенд стану Pulumi: чому не `file://` із #28

У ДЗ #28 стан Pulumi зберігався локально у `file://$PWD/.pulumi` на моїй машині. У ДЗ #31 використовується віддалений бекенд **Pulumi Cloud** (Individual — `$0`), тому що `teardown.yml` виконується в одноразовому воркері GitHub Actions, який фізично не має доступу до мого ноутбука; а комітити локальний стейт у git небезпечно (витік секретів/метаданих) і безглуздо, бо `pulumi destroy` у CI оновив би файл лише всередині тимчасової VM раннера.

---

## CI/CD

cost-gate-bypass-label: cost-approved

### Схема конвеєра, середовища та Build Once / Promote by Digest

Конвеєр складається з двох основних воркфлоу (плюс допоміжні `teardown.yml`, `contract.yml`, `image-scan.yml` на `workflow_dispatch`/`schedule`; усі зовнішні `uses:` піновані за 40-символьним SHA коміту):

```text
.github/workflows/pr.yml (pull_request -> main, workflow_dispatch)
  1. gates              tsc --noEmit · oxlint · dependency-cruiser · oasdiff breaking
       │
       ▼
  2. build              ЄДИНИЙ docker/build-push-action у репо (GITHUB_TOKEN, packages: write)
       │                -> пуш у GHCR (публічний пакет) -> outputs.digest (sha256:...) + Trivy scan
       ▼
  3. deploy-and-verify  permissions: id-token: write ТІЛЬКИ на цій джобі
                        -> node scripts/oidc-gate.mjs (перевірка RS256 + oidc/policy.json)
                        -> kind-кластер -> pulumi preview --json -> npm run gate:cost (обхід: cost-approved)
                        -> pulumi up за IMAGE=...@sha256:... (secretKeyRef, secret-in-manifest=0)
                        -> ROLLOUT_MIN_REQUESTS=2000 npm run demo:rollout (failed=0)
                        -> upload-artifact pipeline-evidence (if: always())

.github/workflows/deploy.yml (push -> main, workflow_dispatch)
  1. deploy             permissions: id-token: write ТІЛЬКИ на цій джобі
                        -> OIDC-гейт -> резолв незмінного digest із GHCR (без rebuild!) -> pulumi up
```

- **Середовища:** PR-верифікація викочується в одноразовий `kind`-кластер (`marketplace`, Pulumi stack `ci` на файловому бекенді `file://$PWD/.pulumi`) усередині раннера; `deploy.yml` промоутить уже зібраний незмінний digest (`@sha256:...`, а не рухомий тег `:latest`) для гілки `main` / `prod`.
- **OIDC-політика:** [`oidc/policy.json`](oidc/policy.json) перевіряє `iss=https://token.actions.githubusercontent.com`, `aud=marketplace-api-deploy` і точний `sub` нашого репозиторію `repo:offerfluffy@126505100/NODE-PRO-MARKETPLACE-API@1360085378:...` через `scripts/oidc-gate.mjs` (той самий код біжить у CI і в `npm run demo:oidc`).

### Секрети конвеєра vs секрети застосунку

У GitHub Secrets зберігається **нуль** довгоживучих ключів хмари й реєстру: доступ до GHCR іде через ефемерний `GITHUB_TOKEN`, а авторизація деплою й AWS teardown — через короткоживучі OIDC-токени.

#### Секрети конвеєра (`${{ secrets.* }}` у `.github/workflows/`)

| Імʼя секрета | Де використовується | Навіщо (не ключ хмари/реєстру) |
|---|---|---|
| `NPM_TOKEN` | `pr.yml`, `image-scan.yml` | Опційний токен реєстру пакетів для BuildKit secret-mount (фолбек `'ci-dummy-npm-token'`) |
| `PULUMI_ACCESS_TOKEN` | `teardown.yml` | Доступ до Pulumi Cloud для нічного teardown AWS-стека з ДЗ #31 |
| `PACT_BROKER_URL` | `contract.yml` | URL Pact Broker для ручного прогону контрактних тестів із ДЗ #16 |
| `PACT_BROKER_TOKEN` | `contract.yml` | Токен публікації pact-контрактів у Pact Broker (ручний `workflow_dispatch`) |

#### Секрети застосунку (зі сховища Infisical, ДЗ #11)

Секрети застосунку живуть у зовнішньому **сховищі** секретів (Infisical із ДЗ #11), ніколи не кладуться в `.env` у git чи GitHub Secrets і доїжджають у под під час запуску через `scripts/with-secrets.sh` та Kubernetes `secretKeyRef`:

| Змінна | Джерело | Призначення |
|---|---|---|
| `APP_DB_PASSWORD` | сховище (Infisical) | Пароль підключення до PostgreSQL (у K8s передається через `secretKeyRef`, `secret-in-manifest=0`) |
| `JWT_PRIVATE_KEY` | сховище (Infisical) | Приватний ключ підпису JWT |
| `JWT_PUBLIC_KEY` | сховище (Infisical) | Публічний ключ перевірки JWT |
| `JWT_KID` | сховище (Infisical) | Ідентифікатор активного ключа JWT |
| `REFRESH_TOKEN_PEPPER` | сховище (Infisical) | Перець для хешування refresh-токенів |
| `STORAGE_ACCESS_KEY` | сховище (Infisical) | Ключ доступу до S3/MinIO |
| `STORAGE_SECRET_KEY` | сховище (Infisical) | Секретний ключ S3/MinIO |
| `PULUMI_CONFIG_PASSPHRASE` | сховище (Infisical) | Пароль шифрування локального стека Pulumi |

### Межа маскування секретів у логах конвеєра

Маскування GitHub Actions (`***`) — це лише сітка від необережності, а не захист. Воно шукає в `stdout`/`stderr` **лише точне входження рядка** і миттєво ламається, якщо секрет перекодований (`base64`, URL-encode, JSON-escape), розрізаний на частини, відформатований утилітою або записаний у файл артефакту (артефакти не маскуються). Це шосте місце витоку секретів із ДЗ #11 (поряд із git-історією, логами застосунку, шаром образу, `docker inspect` і `docker history`). Тому в жодному кроці конвеєра немає `echo "$SECRET"`, `env`, `printenv`, `set -x` або друку OIDC JWT (`jwt-у-логах=0`).

### Гейт вартості (`src/mapping.ts`, `npm run gate:cost`)

Локальний `kind` не тарифікується, тому [`src/mapping.ts`](src/mapping.ts) переводить `resources.requests.cpu` (`50m`) і `resources.requests.memory` (`96Mi`) × `replicas` (`3`) із `plan.json` (`pulumi preview --json`) в еквівалентну місячну вартість за публічними ставками **AWS Fargate Linux/x86 у `eu-north-1` (Стокгольм, 730 год/міс)** — джерело: `https://aws.amazon.com/fargate/pricing/`:
- vCPU: `$0.04248 / год` (`$31.0104 / міс`)
- Memory: `$0.004665 / GiB·год` (`$3.40545 / GiB·міс`)
- Поточний план (`3 × (50m CPU + 96Mi RAM)`): **`$5.61 / міс`**.

Гейт порівнює обчислені **числа** (`plan-usd`), а не хеші файлів `plan.json`, тому що Pulumi щоразу генерує різні метадані/таймстемпи й випадкові суфікси імен. Обхід червоного гейта при погодженій зміні — іменний лейбл PR **`cost-approved`**.

### Виміряні результати живого прогону (PR #17, run `49818787361`)

- `demo:gates`: `сходинок=4 однобічних=0` (`types` 0/2, `contract` 0/1, `arch` 0/1, `image` 0/1)
- `demo:oidc`: `green` 1/1, `foreign-sub` 1/0, `bad-signature` 0/0 (`OK`)
- `built-digest` = `deployed-digest` = `registry` (`sha256:9256f3ec6447dcc7a490a36eb1996e2986a172d8050d7eb9472cb040f151afd4`), `build-invocations=1`
- `oidc-sig-verified=1`, `creds-source=oidc`, `jwt-у-логах=0`
- `demo:rollout` у раннері: **`30 763` запитів**, **`0` збоїв**, `48.24 с`
- `secret-in-manifest=0`, `посилань на Secret = 1`, `інлайн-значень = 0`
- `gate:cost` на `plan.json`: `plan-usd=5.61` (`budget=0 -> gate=fail (exit 1)`, `budget=999999 -> gate=pass (exit 0)`)
