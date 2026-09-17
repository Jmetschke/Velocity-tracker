import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function ReportMappings() {
  const { data, isLoading, error, refetch } = trpc.skus.reportMappings.useQuery();
  const [search, setSearch] = useState("");
  const [report, setReport] = useState("All");
  const rows = (data ?? []).filter(row =>
    (report === "All" || row.report === report) &&
    Object.values(row).join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>QBO &amp; Metrc Report Mappings</CardTitle>
        <p className="text-sm text-muted-foreground">
          Search a report name or a production item to trace mappings in either direction.
          These are import rules: report names map into Production Items. No names are written back to QBO or Metrc.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input aria-label="Search report mappings" placeholder="Search report name, production item, or rule…" value={search} onChange={event => setSearch(event.target.value)} />
          <select aria-label="Filter mappings by report" className="rounded-md border bg-background p-2 text-sm" value={report} onChange={event => setReport(event.target.value)}>
            <option>All</option><option>QBO</option><option>Metrc</option>
          </select>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">How report matching works</summary>
          <div className="mt-2 space-y-2">
            <p>QBO uses saved Product/Service Names from Production Items first, then default product names, then active production item names (normalized exact name, then word matching). Unmatched names are reported during upload. Report totals, headers, samples, discontinued and non-product rows are filtered; active manual matches can include excluded products.</p>
            <p>Metrc uses saved aliases first, default names second, item patterns third, and batch/job keywords fourth. Otherwise it keeps the original item name. Saved aliases for inactive items are disabled; default rules remain available.</p>
            <p>Metrc includes Product Ready For Sale, EO Curing Room, and EO Vault. Gram quantities are excluded. Bulk concentrate, topical, tincture, and Pheotera exclusions can be overridden by tracked items. Curing-room items or items without TestPassed count as work in progress; other included quantities count as available inventory.</p>
            <p>Rules describe current import behavior, not a history of individual uploaded rows. Default rules are shown even when their destination has not yet been added to Production Items. Edit an item to change its saved Metrc aliases.</p>
          </div>
        </details>
        {isLoading ? <p role="status">Loading mappings…</p> : error ? (
          <div role="alert">Could not load mappings: {error.message} <Button variant="outline" onClick={() => refetch()}>Retry</Button></div>
        ) : <>
          <p className="text-sm text-muted-foreground">Showing {rows.length} of {data?.length ?? 0} mapping rules</p>
          <div className="max-h-[600px] overflow-auto">
            <table className="w-full min-w-[700px] text-sm">
              <thead className="sticky top-0 bg-background"><tr className="border-b text-left">
                {['Report', 'From report name / condition', 'To production item', 'Matching rule', 'Status'].map(title => <th key={title} className="p-2 font-medium">{title}</th>)}
              </tr></thead>
              <tbody>{rows.map((row, index) => <tr key={index} className="border-b align-top">
                {[row.report, row.from, row.to, row.rule, row.status].map((value, column) => <td key={column} className="p-2 whitespace-pre-wrap break-words">{value}</td>)}
              </tr>)}</tbody>
            </table>
            {rows.length === 0 && <p className="p-4 text-sm">No mappings match your search.</p>}
          </div>
        </>}
      </CardContent>
    </Card>
  );
}
