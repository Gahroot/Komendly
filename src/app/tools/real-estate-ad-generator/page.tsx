import { GeneratorPageView, generatorMetadata } from "@/components/tools/generator-page";

export const revalidate = 300;
export const metadata = generatorMetadata("real-estate-ad-generator");
export default function Page() {
  return <GeneratorPageView slug="real-estate-ad-generator" />;
}
