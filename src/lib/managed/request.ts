import { z } from "zod";
import { MANAGED_BUDGETS } from "./offer";

const BUDGETS = MANAGED_BUDGETS.map((b) => b.value) as [string, ...string[]];

export const ManagedRequest = z.object({
  name: z.string().trim().min(2, "Add your name.").max(100),
  email: z.string().trim().email("Check your email address.").max(200),
  phone: z.string().trim().min(7, "Add a phone number I can text or call.").max(40),
  website: z.string().trim().min(3, "Add your website or social page.").max(300),
  budget: z.enum(BUDGETS, { message: "Pick a monthly ad budget." }),
  goal: z.string().trim().min(5, "Tell me what you want more of.").max(1500),
});
export type ManagedRequest = z.infer<typeof ManagedRequest>;
