import { cookies } from "next/headers";
import { StudioHome } from "@/components/studio-chat/studio-home";
import { OZZY_FILMS_COOKIE } from "@/lib/ozzy-films";
import { captainEnabled, railData } from "@/lib/studio/page-data";
import { studioAccess } from "@/lib/studio/server";
import { STUDIO_TOOL_SLUG } from "@/lib/studio/tool";

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ prompt?: string; remix?: string; from?: string }> }) {
  const { workspace, user } = await studioAccess();
  const captain = await captainEnabled(user, workspace);
  const { sessions, account } = await railData(workspace);
  const { prompt, remix, from } = await searchParams;
  const showFilms = !(await cookies()).has(OZZY_FILMS_COOKIE);
  return <StudioHome captain={captain} showFilms={showFilms} sessions={sessions} account={account} initialPrompt={prompt?.slice(0, 8000) ?? null} initialRemix={remix?.slice(0, 2000) ?? null} initialSource={from === STUDIO_TOOL_SLUG ? STUDIO_TOOL_SLUG : undefined} />;
}
