import { GeneratorPageView, generatorMetadata } from "@/components/tools/generator-page";

export const revalidate = 300;
export const metadata = generatorMetadata("website-to-ads");
export default function Page() {
  return <GeneratorPageView slug="website-to-ads" />;
}
