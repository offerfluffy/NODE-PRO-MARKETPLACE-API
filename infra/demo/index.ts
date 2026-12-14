import * as pulumi from "@pulumi/pulumi";
import { createRds } from "./rds";
import { createAlb } from "./alb";
import { createOptionalNat } from "./nat";

// Guardrail registered BEFORE any resource: ensures RDS can never block `pulumi destroy`
// or leave behind a paid final snapshot after teardown.
pulumi.runtime.registerResourceTransform(async (args) =>
  args.type === "aws:rds/instance:Instance"
    ? {
        props: {
          ...args.props,
          deletionProtection: false,
          skipFinalSnapshot: true,
        },
        opts: args.opts,
      }
    : undefined,
);

// Pull network & SG outputs from the $0/hr `base` stack instead of hardcoding IDs
const base = new pulumi.StackReference("offerfluffy-org/marketplace-api-aws-base/base");
const publicSubnetIds = base.requireOutput("publicSubnetIds") as pulumi.Output<string[]>;
const privateSubnetIds = base.requireOutput("privateSubnetIds") as pulumi.Output<string[]>;
const albSecurityGroupId = base.requireOutput("albSecurityGroupId") as pulumi.Output<string>;
const rdsSecurityGroupId = base.requireOutput("rdsSecurityGroupId") as pulumi.Output<string>;

const cfg = new pulumi.Config("hw31");
const withNat = cfg.getBoolean("withNat") ?? false;

const rds = createRds(privateSubnetIds, rdsSecurityGroupId);
const alb = createAlb(publicSubnetIds, albSecurityGroupId);
const nat = createOptionalNat(publicSubnetIds.apply((ids) => ids[0]), withNat);

export const dbInstanceId = rds.dbInstanceId;
export const dbEndpoint = rds.dbEndpoint;
export const albDnsName = alb.albDnsName;
export const targetGroupArn = alb.targetGroupArn;
export const natGatewayId = nat.natGatewayId;
