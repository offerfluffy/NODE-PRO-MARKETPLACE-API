import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

const oidcProvider = new aws.iam.OpenIdConnectProvider("hw31-base-github-oidc",
  {
    url: "https://token.actions.githubusercontent.com",
    clientIdLists: ["sts.amazonaws.com"],
    thumbprintLists: ["6938fd4d98bab03faadb97b34396831e3780aea1"]
  });

const teardownRole = new aws.iam.Role("hw31-base-ci-teardown-role", {
  assumeRolePolicy: pulumi.jsonStringify({
    Version: "2012-10-17", Statement: [{
      Effect: "Allow",
      Action: "sts:AssumeRoleWithWebIdentity",
      Principal: { Federated: oidcProvider.arn },
      Condition: {
        StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        StringLike: { "token.actions.githubusercontent.com:sub": "repo:offerfluffy@126505100/NODE-PRO-MARKETPLACE-API@1360085378:*" }
      }
    }]
  })
});

const teardownPolicy = new aws.iam.RolePolicy("hw31-base-ci-teardown-policy", {
  role: teardownRole.id,
  policy: JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "CheckTaggedResources",
        Effect: "Allow",
        Action: ["tag:GetResources"],
        Resource: "*",
      },
      {
        Sid: "TeardownAndCheckRds",
        Effect: "Allow",
        Action: [
          "rds:DescribeDBInstances",
          "rds:DeleteDBInstance",
          "rds:DescribeDBSubnetGroups",
          "rds:DeleteDBSubnetGroup",
          "rds:ListTagsForResource",
        ],
        Resource: "*",
      },
      {
        Sid: "TeardownAndCheckAlb",
        Effect: "Allow",
        Action: [
          "elasticloadbalancing:DescribeLoadBalancers",
          "elasticloadbalancing:DeleteLoadBalancer",
          "elasticloadbalancing:DescribeTargetGroups",
          "elasticloadbalancing:DeleteTargetGroup",
          "elasticloadbalancing:DescribeListeners",
          "elasticloadbalancing:DeleteListener",
          "elasticloadbalancing:DescribeTags",
          "elasticloadbalancing:DescribeTargetHealth",
          "elasticloadbalancing:DescribeLoadBalancerAttributes",
          "elasticloadbalancing:DescribeTargetGroupAttributes",
          "elasticloadbalancing:DeregisterTargets",
        ],
        Resource: "*",
      },
      {
        Sid: "TeardownLambdaTarget",
        Effect: "Allow",
        Action: [
          "lambda:GetFunction",
          "lambda:GetFunctionCodeSigningConfig",
          "lambda:DeleteFunction",
          "lambda:GetPolicy",
          "lambda:RemovePermission",
          "lambda:ListVersionsByFunction",
          "iam:GetRole",
          "iam:DeleteRole",
          "iam:ListInstanceProfilesForRole",
          "iam:ListAttachedRolePolicies",
          "iam:DetachRolePolicy",
          "iam:ListRolePolicies",
          "iam:DeleteRolePolicy",
        ],
        Resource: "*",
      },
      {
        Sid: "TeardownAndCheckEc2NatEip",
        Effect: "Allow",
        Action: [
          "ec2:DescribeNatGateways",
          "ec2:DeleteNatGateway",
          "ec2:DescribeAddresses",
          "ec2:ReleaseAddress",
          "ec2:DescribeNetworkInterfaces",
          "ec2:DescribeSubnets",
          "ec2:DescribeVpcs",
          "ec2:DescribeSecurityGroups",
          "ec2:DescribeRouteTables",
          "ec2:DeleteRoute",
        ],
        Resource: "*",
      },
    ],
  }),
});

export const teardownRoleArn = teardownRole.arn;
export const teardownRoleName = teardownRole.name;
export const teardownPolicyName = teardownPolicy.name;