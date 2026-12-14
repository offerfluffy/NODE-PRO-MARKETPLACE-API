import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export function createOptionalNat(publicSubnetId: pulumi.Input<string>, enabled: boolean) {
  if (!enabled) return { natGatewayId: undefined }

  const eip = new aws.ec2.Eip("hw31-demo-nat-eip", { domain: "vpc" })
  const nat = new aws.ec2.NatGateway("hw31-demo-nat", { allocationId: eip.id, subnetId: publicSubnetId })

  return {
    natGatewayId: nat.id
  }
}