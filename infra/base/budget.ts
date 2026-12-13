import * as aws from "@pulumi/aws"
import * as pulumi from "@pulumi/pulumi"

export const budget = new aws.budgets.Budget("marketplace-api-aws-base", {
  budgetType: "COST",
  limitAmount: "5",
  limitUnit: "USD",
  timeUnit: "MONTHLY",
  notifications: [{
    comparisonOperator: "GREATER_THAN",
    threshold: 20,
    thresholdType: "PERCENTAGE",
    notificationType: "ACTUAL",
    subscriberEmailAddresses: [new pulumi.Config("hw31").require("budgetEmail")]
  }]
})