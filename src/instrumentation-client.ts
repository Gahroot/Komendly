import { initBotId } from "botid/client/core";
import { BOT_PROTECTED } from "@/lib/bot-check/paths";

initBotId({ protect: [...BOT_PROTECTED] });
