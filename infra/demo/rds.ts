import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export function createRds(
  privateSubnetIds: pulumi.Input<pulumi.Input<string>[]>,
  rdsSecurityGroupId: pulumi.Input<string>,
) {
  const subnetGroup = new aws.rds.SubnetGroup("hw31-demo-rds-subnets", { subnetIds: privateSubnetIds });
  const db = new aws.rds.Instance("hw31-demo-postgres", {
    engine: "postgres", instanceClass: "db.t4g.micro",
    allocatedStorage: 20, storageType: "gp3", storageEncrypted: true,
    multiAz: true, backupRetentionPeriod: 1, publiclyAccessible: false,
    dbSubnetGroupName: subnetGroup.name, vpcSecurityGroupIds: [rdsSecurityGroupId],
    dbName: "marketplace", username: "appuser", password: process.env.POSTGRES_PASSWORD,
    skipFinalSnapshot: true, deletionProtection: false
  })

  return {
    dbInstanceId: db.identifier,
    dbEndpoint: db.endpoint
  }
}