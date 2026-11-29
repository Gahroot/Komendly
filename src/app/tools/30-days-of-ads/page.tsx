import { GeneratorPageView, generatorMetadata } from "@/components/tools/generator-page";

export const revalidate = 300;
export const metadata = generatorMetadata("30-days-of-ads");
export default function Page() {
  return <GeneratorPageView slug="30-days-of-ads" />;
}
