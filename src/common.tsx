import { useState } from "react";
import { type Code, codes, teams } from "./model.ts";
export function TeamName({ code }: { code: Code }) {
  return code === "POR" ? (
    <>
      トレイル
      <wbr />
      ブレイザーズ
    </>
  ) : (
    teams[code]
  );
}
export function Logo({ src }: { src: string | null }) {
  const [failed, setFailed] = useState<string>();
  return src ? (
    <img
      className={failed === src ? "logo unavailable" : "logo"}
      src={src}
      width="18"
      height="18"
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(src)}
    />
  ) : null;
}
export function Loading({ label = "読み込み中…" }: { label?: string }) {
  return (
    <span className="loading" role="status" aria-label={label}>
      <span aria-hidden="true" />
    </span>
  );
}
export function Notice({
  code,
  retry,
  conference,
}: {
  code?: string;
  retry?: () => void;
  conference?: "west" | "east";
}) {
  if (!code)
    return (
      <p>
        <Loading />
      </p>
    );
  if (code === "unconfigured") {
    const start = conference === "east" ? 0 : 15;
    return (
      <>
        <section className="notice">
          <svg
            viewBox="0 0 160 84"
            width="144"
            aria-hidden="true"
            fill="none"
            stroke="var(--blue)"
            strokeWidth="2.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <ellipse
              cx="79"
              cy="76"
              rx="65"
              ry="5"
              fill="#e6ebef"
              stroke="none"
            />
            <rect x="78" y="9" width="56" height="37" rx="4" fill="#eef5fa" />
            <path d="M96 36V23H116V36M90 40L96 62H116L122 40M94 52H118M100 40L106 62L112 40" />
            <path stroke="var(--accent)" strokeWidth="4" d="M87 39H125" />
            <circle cx="48" cy="56" r="19" fill="#f9c6ce" />
            <path d="M30 51L66 61M43 74L53 38M32 65Q52 58 39 40M56 73Q43 55 64 47M24 27L31 33M43 19L44 26M20 43L14 41" />
          </svg>
          <h2>データ接続の準備中です</h2>
          <p>時間をおいてお試しください。</p>
          {!conference && <a href="#standings">東西のチームを見る →</a>}
        </section>
        {conference && (
          <>
            <h2>所属チーム</h2>
            <ul>
              {codes.slice(start, start + 15).map((c) => (
                <li key={c}>
                  <b>{c}</b>
                  {teams[c]}
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  }
  const message: Record<string, string> = {
    limit: "利用上限に達しました。時間をおいてお試しください。",
    auth: "データ接続に失敗しました。時間をおいてお試しください。",
  };
  return (
    <p role="alert">
      {message[code] ?? "データを取得できませんでした。"}{" "}
      <button type="button" data-reload="" onClick={retry} disabled={!retry}>
        再試行
      </button>
    </p>
  );
}
