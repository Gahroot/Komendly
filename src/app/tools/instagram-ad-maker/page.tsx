import { GeneratorPageView, generatorMetadata } from "@/components/tools/generator-page";

export const revalidate = 300;
export const metadata = generatorMetadata("instagram-ad-maker");
export default function Page() {
  return <GeneratorPageView slug="instagram-ad-maker" />;
}
