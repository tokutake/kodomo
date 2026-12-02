import { Flash } from "@/lib/ui";

export default async function Signup({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const sp = await searchParams;
  return (
    <>
      <h1>登録</h1>
      <Flash e={sp.e} />
      <form method="post" action="/api/users">
        <input type="hidden" name="_back" value="/signup" />
        <p><input name="name" placeholder="ユーザー名" autoComplete="username" required /></p>
        <p><input name="password" type="password" placeholder="パスワード（8文字以上）" autoComplete="new-password" required minLength={8} /></p>
        <button>登録</button>
      </form>
    </>
  );
}
