import { GeneratorPageView, generatorMetadata } from "@/components/tools/generator-page";

export const revalidate = 300;
export const metadata = generatorMetadata("facebook-ad-generator");
export default function Page() {
  return <GeneratorPageView slug="facebook-ad-generator" />;
}
