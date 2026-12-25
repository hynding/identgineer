import { describeAccounts } from "./accounts";

// One Strapi a process: each way it issues tokens has a file of its own.
describeAccounts("legacy-support");
