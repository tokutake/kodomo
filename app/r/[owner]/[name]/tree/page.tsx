import { CodeView } from "@/lib/codeview";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ ref?: string; path?: string; e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  return <CodeView owner={owner} name={name} ref={sp.ref} path={sp.path ?? ""} e={sp.e} />;
}
