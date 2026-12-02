import { Flash } from "@/lib/ui";

export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const sp = await searchParams;
  return (
    <>
      <h1>ログイン</h1>
      <Flash e={sp.e} />
      <form method="post" action="/api/login">
        <input type="hidden" name="_back" value="/login" />
        <p><input name="name" placeholder="ユーザー名" autoComplete="username" required /></p>
        <p><input name="password" type="password" placeholder="パスワード" autoComplete="current-password" required /></p>
        <button>ログイン</button>
      </form>
    </>
  );
}
