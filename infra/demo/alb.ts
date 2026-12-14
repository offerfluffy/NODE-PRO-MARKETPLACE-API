import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const PREFIX = "hw31-demo";

export function createAlb(
  publicSubnetIds: pulumi.Input<pulumi.Input<string>[]>,
  albSecurityGroupId: pulumi.Input<string>,
) {
  // 1. IAM Role for Lambda — allows AWS Lambda service to execute our function
  const lambdaRole = new aws.iam.Role(`${PREFIX}-alb-lambda-role`, {
    assumeRolePolicy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: "sts:AssumeRole",
          Principal: { Service: "lambda.amazonaws.com" },
        },
      ],
    }),
  });

  // 2. Lambda Function — tiny $0/hr HTTP responder for ALB + health check
  const lambdaFn = new aws.lambda.Function(`${PREFIX}-alb-health-fn`, {
    role: lambdaRole.arn,
    runtime: "nodejs22.x",
    handler: "index.handler",
    code: new pulumi.asset.AssetArchive({
      "index.mjs": new pulumi.asset.StringAsset(
        `export const handler = async () => ({
  statusCode: 200,
  statusDescription: "200 OK",
  isBase64Encoded: false,
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ status: "ok", service: "marketplace-api-hw31" }),
});\n`,
      ),
    }),
  });

  // 3. Internet-facing Application Load Balancer in the two public subnets
  const alb = new aws.lb.LoadBalancer(`${PREFIX}-alb`, {
    internal: false,
    loadBalancerType: "application",
    subnets: publicSubnetIds,
    securityGroups: [albSecurityGroupId],
  });

  // 4. Target Group — tells ALB who receives traffic and how to check health
  const targetGroup = new aws.lb.TargetGroup(`${PREFIX}-tg`, {
    targetType: "lambda",
    healthCheck: {
      enabled: true, // required for Lambda targets (off by default!)
      path: "/health",
      matcher: "200",
      timeout: 5, // Lambda TG default timeout is 30s, which must be < interval
      interval: 15,
      healthyThreshold: 2,
      unhealthyThreshold: 2,
    },
  });

  // 5. Permission — explicitly lets ELBv2 invoke our Lambda (without this, attach fails)
  const lambdaPermission = new aws.lambda.Permission(`${PREFIX}-alb-invoke-perm`, {
    action: "lambda:InvokeFunction",
    function: lambdaFn.name,
    principal: "elasticloadbalancing.amazonaws.com",
    sourceArn: targetGroup.arn,
  });

  // 6. Attachment — registers Lambda inside the Target Group (only after permission exists)
  new aws.lb.TargetGroupAttachment(
    `${PREFIX}-tg-attach`,
    {
      targetGroupArn: targetGroup.arn,
      targetId: lambdaFn.arn,
    },
    { dependsOn: [lambdaPermission] },
  );

  // 7. HTTP Listener (port 80) — forwards all incoming ALB requests to our Target Group
  new aws.lb.Listener(`${PREFIX}-http-listener`, {
    loadBalancerArn: alb.arn,
    port: 80,
    protocol: "HTTP",
    defaultActions: [
      {
        type: "forward",
        targetGroupArn: targetGroup.arn,
      },
    ],
  });

  return {
    albDnsName: alb.dnsName,
    targetGroupArn: targetGroup.arn,
  };
}
