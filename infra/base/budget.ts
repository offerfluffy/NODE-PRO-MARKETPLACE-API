import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const PREFIX = "hw31-base";
const cfg = new pulumi.Config("hw31");

const budget = new aws.budgets.Budget(`${PREFIX}-monthly-budget`, {
  budgetType: "COST",
  limitAmount: "5",
  limitUnit: "USD",
  timeUnit: "MONTHLY",
  notifications: [
    {
      comparisonOperator: "GREATER_THAN",
      threshold: 20,
      thresholdType: "PERCENTAGE",
      notificationType: "ACTUAL",
      subscriberEmailAddresses: [cfg.require("budgetEmail")],
    },
  ],
});

export const budgetName = budget.name;