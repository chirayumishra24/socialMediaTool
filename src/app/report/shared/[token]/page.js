import TargetReport from "@/components/TargetReport";
import { SHARE_WEEKS } from "@/lib/report-share-core";

// The address is the key to the report: keep it out of search engines and out
// of the Referer header when a visitor opens a post.
export const metadata = {
  title: "Social media report",
  description: "Weekly social media results against targets.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Public, read-only report for whoever holds the link. */
export default async function SharedReportPage({ params }) {
  const { token } = await params;
  return (
    <main className="flex-1 overflow-y-auto">
      <header className="bg-[#0F2942] text-white">
        <div className="mx-auto max-w-[110rem] px-4 py-6 sm:px-8">
          <h1 className="text-2xl font-bold">Social media report</h1>
          <p className="mt-1 text-sm text-slate-200">Instagram and YouTube results against their targets, week by week.</p>
        </div>
      </header>
      <div className="mx-auto max-w-[110rem] px-4 py-6 sm:px-8">
        <TargetReport endpoint={`/api/shared-report/${encodeURIComponent(token)}`} maxWeeksBack={SHARE_WEEKS} />
      </div>
    </main>
  );
}
