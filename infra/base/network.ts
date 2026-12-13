import * as aws from "@pulumi/aws";

const PREFIX = "hw31-base";

// 1. VPC — our isolated private network (65,536 internal IPs, non-overlapping CIDR)
const vpc = new aws.ec2.Vpc(`${PREFIX}-vpc`, {
  cidrBlock: "10.31.0.0/16",
  enableDnsSupport: true,
  enableDnsHostnames: true, // required so RDS gets a resolvable DNS hostname
});

// 2. Internet Gateway — the single entry/exit door between our VPC and the public internet
const igw = new aws.ec2.InternetGateway(`${PREFIX}-igw`, {
  vpcId: vpc.id,
});

// 3. Subnets — 2 public + 2 private spread across 2 different Availability Zones
const azs = aws.getAvailabilityZonesOutput({ state: "available" });

const publicSubnets = [
  { name: "public-a", cidr: "10.31.1.0/24", azIndex: 0 },
  { name: "public-b", cidr: "10.31.2.0/24", azIndex: 1 },
].map(
  (cfg) =>
    new aws.ec2.Subnet(`${PREFIX}-${cfg.name}`, {
      vpcId: vpc.id,
      cidrBlock: cfg.cidr,
      availabilityZone: azs.names[cfg.azIndex],
      mapPublicIpOnLaunch: true,
    }),
);

const privateSubnets = [
  { name: "private-a", cidr: "10.31.11.0/24", azIndex: 0 },
  { name: "private-b", cidr: "10.31.12.0/24", azIndex: 1 },
].map(
  (cfg) =>
    new aws.ec2.Subnet(`${PREFIX}-${cfg.name}`, {
      vpcId: vpc.id,
      cidrBlock: cfg.cidr,
      availabilityZone: azs.names[cfg.azIndex],
      mapPublicIpOnLaunch: false,
    }),
);

// 4. Route Tables — public has 0.0.0.0/0 -> IGW; private has NO default internet route
const publicRt = new aws.ec2.RouteTable(`${PREFIX}-rt-public`, {
  vpcId: vpc.id,
  routes: [{ cidrBlock: "0.0.0.0/0", gatewayId: igw.id }],
});

const privateRt = new aws.ec2.RouteTable(`${PREFIX}-rt-private`, {
  vpcId: vpc.id,
  // Intentionally empty: private subnets only get the implicit VPC-local route (private-default-route=0)
});

publicSubnets.forEach((subnet, i) => {
  new aws.ec2.RouteTableAssociation(`${PREFIX}-rta-public-${i}`, {
    routeTableId: publicRt.id,
    subnetId: subnet.id,
  });
});

privateSubnets.forEach((subnet, i) => {
  new aws.ec2.RouteTableAssociation(`${PREFIX}-rta-private-${i}`, {
    routeTableId: privateRt.id,
    subnetId: subnet.id,
  });
});

// 5. Security Groups — stateful resource-level firewalls (attached to our VPC)
const albSg = new aws.ec2.SecurityGroup(`${PREFIX}-sg-alb`, {
  vpcId: vpc.id,
  description: "Allow public HTTP traffic to the Internet-facing ALB",
  ingress: [
    {
      // Port 80/tcp is open to 0.0.0.0/0 so external clients and health-check demos can reach the public ALB over HTTP
      description: "Public HTTP ingress to ALB",
      protocol: "tcp",
      fromPort: 80,
      toPort: 80,
      cidrBlocks: ["0.0.0.0/0"],
    },
  ],
  egress: [
    {
      // All outbound allowed so ALB can forward requests and health checks to targets inside the VPC
      description: "Allow all outbound traffic from ALB",
      protocol: "-1",
      fromPort: 0,
      toPort: 0,
      cidrBlocks: ["0.0.0.0/0"],
    },
  ],
});

const rdsSg = new aws.ec2.SecurityGroup(`${PREFIX}-sg-rds`, {
  vpcId: vpc.id,
  description: "Allow PostgreSQL access only from inside the VPC",
  ingress: [
    {
      // Port 5432/tcp is restricted to the VPC CIDR so only internal workloads (never the public internet) can connect to PostgreSQL
      description: "PostgreSQL access from inside VPC only",
      protocol: "tcp",
      fromPort: 5432,
      toPort: 5432,
      cidrBlocks: [vpc.cidrBlock],
    },
  ],
  egress: [
    {
      // Outbound traffic from RDS (stateful responses are automatic; egress kept restricted to VPC)
      description: "Allow outbound traffic within VPC",
      protocol: "-1",
      fromPort: 0,
      toPort: 0,
      cidrBlocks: [vpc.cidrBlock],
    },
  ],
});

export const vpcId = vpc.id;
export const publicSubnetIds = publicSubnets.map((s) => s.id);
export const privateSubnetIds = privateSubnets.map((s) => s.id);
export const albSecurityGroupId = albSg.id;
export const rdsSecurityGroupId = rdsSg.id;
