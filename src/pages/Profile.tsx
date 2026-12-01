import { Fragment } from "react";
import { useAuth } from "../context/AuthContext";

export default function Profile() {
  const user = useAuth().session?.user;
  const rows: [string, string][] = [
    ["Name", user?.user_metadata?.name ?? "-"],
    ["Email", user?.email ?? "-"],
    ["Joined", user?.created_at ? new Date(user.created_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "-"],
  ];
  return (
    <section className="max-w-md">
      <h1 className="mb-4 text-2xl font-bold">Profile</h1>
      <dl className="panel grid grid-cols-[6rem_1fr] gap-y-2 text-sm">
        {rows.map(([k, v]) => (<Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v}</dd></Fragment>))}
      </dl>
    </section>
  );
}
