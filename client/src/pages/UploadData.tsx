import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { metrcRoomKey } from "@shared/metrc-rooms";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Upload,
  FileSpreadsheet,
  Loader2,
  CheckCircle,
  XCircle,
  TrendingUp,
  ShieldCheck,
  Package,
  AlertTriangle,
  BookOpen,
  X,
} from "lucide-react";
import { useState, useRef } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { toast } from "sonner";
import { format } from "date-fns";
import {
  ValidationReport,
  type ValidationResult,
} from "@/components/ValidationReport";

interface QbParseResult {
  totalRows: number;
  matchedItems: number;
  excludedRows: number;
  unmatchedRows: Array<{ name: string; reason: string }>;
  months: string[];
}

interface AiVelocity {
  skuName: string;
  dailyVelocity: number;
  monthsAnalyzed: number;
  totalUnits: number;
  notes: string;
}

interface AiAnalysis {
  summary: string;
  velocities: AiVelocity[];
}

type DistruUpload = inferRouterOutputs<AppRouter>["sales"]["uploadDistru"];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

interface MetrcResult {
  status?: "completed" | "needs_confirmation";
  snapshotId: number | null;
  matchedItems: number;
  totalRows: number;
  includedRows: number;
  excludedRows: number;
  unmatchedNames: string[];
  unmatchedRows: Array<{ item: string; qty: number; reason: string }>;
  parsedItems: Array<{ skuName: string; available: number; wip: number }>;
  newSkuNames?: string[];
}

export default function UploadData() {
  const utils = trpc.useUtils();

  // ─── METRC Upload ────────────────────────────────────────────────
  const [metrcFile, setMetrcFile] = useState<File | null>(null);
  const [metrcResult, setMetrcResult] = useState<MetrcResult | null>(null);
  const [pendingMetrcUpload, setPendingMetrcUpload] = useState<{
    fileBase64: string;
    fileName: string;
    newSkuNames: string[];
  } | null>(null);
  const metrcRef = useRef<HTMLInputElement>(null);

  const metrcRooms = trpc.inventory.metrcRooms.useQuery();
  const [roomDraft, setRoomDraft] = useState<string[] | null>(null);
  const [newRoom, setNewRoom] = useState("");
  const rooms = roomDraft ?? metrcRooms.data ?? [];
  const roomsChanged = JSON.stringify(rooms) !== JSON.stringify(metrcRooms.data ?? []);
  const saveRooms = trpc.inventory.saveMetrcRooms.useMutation({
    onSuccess: saved => {
      utils.inventory.metrcRooms.setData(undefined, saved);
      setRoomDraft(null);
      toast.success("METRC rooms saved");
    },
    onError: error => toast.error(error.message),
  });
  const [metrcValidation, setMetrcValidation] =
    useState<ValidationResult | null>(null);
  const [invValidation, setInvValidation] = useState<ValidationResult | null>(
    null
  );
  const [qbValidation, setQbValidation] = useState<ValidationResult | null>(
    null
  );

  const metrcUpload = trpc.inventory.uploadMetrc.useMutation({
    onSuccess: (data, variables) => {
      setMetrcValidation(data.validation ?? null);
      if (data.validation && !data.validation.valid) {
        toast.error("METRC upload blocked — validation errors found");
        setMetrcFile(null);
        if (metrcRef.current) metrcRef.current.value = "";
        return;
      }
      if (data.status === "needs_confirmation") {
        const newSkuNames = data.newSkuNames ?? [];
        setPendingMetrcUpload({
          fileBase64: variables.fileBase64,
          fileName: variables.fileName,
          newSkuNames,
        });
        setMetrcResult(data as MetrcResult);
        toast.info(
          `METRC found ${newSkuNames.length} new SKU${newSkuNames.length === 1 ? "" : "s"} to review`
        );
        return;
      }
      utils.inventory.latestSnapshot.invalidate();
      utils.inventory.allSnapshots.invalidate();
      utils.skus.list.invalidate();
      utils.production.suggestions.invalidate();
      setMetrcResult(data as MetrcResult);
      const unmatchedCount = data.unmatchedNames?.length ?? 0;
      const newSkuCount = data.newSkuNames?.length ?? 0;
      if (unmatchedCount > 0) {
        toast.success(
          `METRC parsed: ${data.matchedItems} SKUs matched, ${unmatchedCount} unmatched`
        );
      } else if (newSkuCount > 0) {
        toast.success(
          `METRC parsed: ${data.matchedItems} SKUs matched, ${newSkuCount} new SKU${newSkuCount === 1 ? "" : "s"} added`
        );
      } else {
        toast.success(
          `METRC parsed: ${data.matchedItems} SKUs matched successfully`
        );
      }
      setMetrcFile(null);
      if (metrcRef.current) metrcRef.current.value = "";
    },
    onError: e => toast.error("METRC upload failed: " + e.message),
  });

  const roomControlsDisabled = !metrcRooms.data || saveRooms.isPending ||
    metrcUpload.isPending || Boolean(pendingMetrcUpload);

  // ─── Inventory Upload (legacy format) ────────────────────────────
  const [inventoryFile, setInventoryFile] = useState<File | null>(null);
  const invRef = useRef<HTMLInputElement>(null);

  const inventoryUpload = trpc.inventory.upload.useMutation({
    onSuccess: data => {
      setInvValidation(data.validation ?? null);
      if (data.validation && !data.validation.valid) {
        toast.error("Inventory upload blocked — validation errors found");
        setInventoryFile(null);
        return;
      }
      utils.inventory.latestSnapshot.invalidate();
      utils.inventory.allSnapshots.invalidate();
      utils.production.suggestions.invalidate();
      if (data.unmatchedNames && data.unmatchedNames.length > 0) {
        toast.success(
          `Inventory uploaded: ${data.matchedItems}/${data.totalParsed} SKUs matched. Unmatched: ${data.unmatchedNames.join(", ")}`
        );
      } else {
        toast.success(
          `Inventory uploaded: ${data.matchedItems}/${data.totalParsed} SKUs matched successfully`
        );
      }
      setInventoryFile(null);
    },
    onError: e => toast.error("Upload failed: " + e.message),
  });

  // ─── QuickBooks Sales Upload ──────────────────────────────────────
  const [qbFile, setQbFile] = useState<File | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysis | null>(null);
  const [qbParseResult, setQbParseResult] = useState<QbParseResult | null>(
    null
  );
  const { data: mappingSkus } = trpc.skus.list.useQuery();
  const [pendingQb, setPendingQb] = useState<{ fileBase64: string; fileName: string } | null>(null);
  const [qbMappings, setQbMappings] = useState<Record<string, string>>({});
  const qbRef = useRef<HTMLInputElement>(null);

  const qbUpload = trpc.sales.uploadQuickBooks.useMutation({
    onSuccess: (data, variables) => {
      if (data.status === "needs_mapping") {
        setQbParseResult(data.parseResult);
        setPendingQb({ fileBase64: variables.fileBase64, fileName: variables.fileName });
        setQbMappings({});
        return;
      }
      setPendingQb(null);
      setQbValidation(data.validation ?? null);
      setQbParseResult(data.parseResult);
      if (data.status === "validation_failed") {
        toast.error("QuickBooks upload blocked — validation errors found");
        setQbFile(null);
        return;
      }
      utils.sales.uploads.invalidate();
      utils.sales.velocityHistory.invalidate();
      utils.sales.skuVelocityHistory.invalidate();
      utils.skus.list.invalidate();
      utils.production.suggestions.invalidate();
      if (data.status === "completed") {
        toast.success("QuickBooks sales analyzed. Velocities updated.");
        setDistruAnalysis(null);
        setAiAnalysis(data.analysis);
      } else {
        toast.error(data.error || "Sales analysis failed.");
      }
      setQbFile(null);
    },
    onError: e => toast.error("QB upload failed: " + e.message),
  });

  const distruRef = useRef<HTMLInputElement>(null);
  const [distruFile, setDistruFile] = useState<File | null>(null);
  const [pendingDistru, setPendingDistru] = useState<{
    fileName: string;
    fileBase64: string;
    report: Extract<DistruUpload, { status: "needs_mapping" }>["report"];
  } | null>(null);
  const [distruMappings, setDistruMappings] = useState<Record<string, string>>({});
  const [distruAnalysis, setDistruAnalysis] = useState<Extract<DistruUpload, { status: "completed" }>["analysis"] | null>(null);
  const distruUpload = trpc.sales.uploadDistru.useMutation({
    onSuccess: (data, { fileName, fileBase64 }) => {
      if (data.status === "needs_mapping") {
        setPendingDistru({ fileName, fileBase64, report: data.report });
        setDistruMappings({});
        return;
      }
      setPendingDistru(null);
      setDistruFile(null);
      if (distruRef.current) distruRef.current.value = "";
      void utils.sales.uploads.invalidate();
      if (data.status === "superseded") {
        toast.info("A newer sales report was already applied.");
        return;
      }
      void utils.sales.velocityHistory.invalidate();
      void utils.sales.skuVelocityHistory.invalidate();
      void utils.skus.list.invalidate();
      void utils.production.suggestions.invalidate();
      setAiAnalysis(null);
      setDistruAnalysis(data.analysis);
      toast.success(`Distru velocities updated using ${data.analysis.days} calendar days.`);
    },
    onError: error => {
      void utils.sales.uploads.invalidate();
      toast.error(error.message);
    },
  });

  // ─── Legacy Sales Upload ────────────────────────────────────────
  const [salesFile, setSalesFile] = useState<File | null>(null);
  const salesRef = useRef<HTMLInputElement>(null);

  const salesUpload = trpc.sales.upload.useMutation({
    onSuccess: data => {
      utils.sales.uploads.invalidate();
      utils.sales.velocityHistory.invalidate();
      utils.skus.list.invalidate();
      utils.production.suggestions.invalidate();
      if (data.status === "completed") {
        toast.success("Sales data analyzed successfully. Velocities updated.");
        setAiAnalysis(data.analysis);
      } else {
        toast.error(data.error || "Sales analysis failed.");
      }
      setSalesFile(null);
    },
    onError: e => toast.error("Upload failed: " + e.message),
  });

  const { data: snapshots } = trpc.inventory.allSnapshots.useQuery();
  const { data: salesUploads } = trpc.sales.uploads.useQuery();
  const activeSalesUpload = salesUploads?.find(upload =>
    upload.status === "completed" && /^(?:\[QB\]|\[Distru\]) /.test(upload.fileName ?? "")
  );

  const handleMetrcUpload = async () => {
    if (!metrcFile) return;
    const base64 = await fileToBase64(metrcFile);
    metrcUpload.mutate({ fileBase64: base64, fileName: metrcFile.name });
  };

  const confirmNewMetrcSkus = () => {
    if (!pendingMetrcUpload) return;
    metrcUpload.mutate({
      fileBase64: pendingMetrcUpload.fileBase64,
      fileName: pendingMetrcUpload.fileName,
      allowNewSkus: true,
    });
    setPendingMetrcUpload(null);
  };

  const handleInventoryUpload = async () => {
    if (!inventoryFile) return;
    const base64 = await fileToBase64(inventoryFile);
    inventoryUpload.mutate({
      fileBase64: base64,
      fileName: inventoryFile.name,
    });
  };

  const handleQbUpload = async () => {
    if (!qbFile) return;
    setAiAnalysis(null);
    setQbParseResult(null);
    setQbValidation(null);
    const base64 = await fileToBase64(qbFile);
    qbUpload.mutate({ fileBase64: base64, fileName: qbFile.name });
  };

  const handleSalesUpload = async () => {
    if (!salesFile) return;
    const base64 = await fileToBase64(salesFile);
    salesUpload.mutate({ fileBase64: base64, fileName: salesFile.name });
  };

  const handleDistruUpload = async () => {
    if (!distruFile) return;
    if (distruFile.size > 7_500_000) {
      toast.error("Choose a PDF no larger than 7.5 MB.");
      return;
    }
    try {
      distruUpload.mutate({ fileName: distruFile.name, fileBase64: await fileToBase64(distruFile) });
    } catch {
      toast.error("The selected PDF could not be read.");
    }
  };

  const unmatchedDistruNames = Array.from(new Set(pendingDistru?.report.unmatchedRows.map(row => row.name) ?? []));

  return (
    <div className="space-y-6">
      <Dialog open={Boolean(pendingQb)} onOpenChange={open => { if (!open && !qbUpload.isPending) setPendingQb(null); }}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Map unmatched QBO items</DialogTitle>
            <DialogDescription>Choose the SKU for each QBO item. Mappings are saved for future uploads, and this report will be processed with your selections. Leave an item skipped to exclude it from this upload.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {Array.from(new Set(qbParseResult?.unmatchedRows.map(row => row.name) ?? [])).map((name, index) => (
              <div key={name} className="space-y-1">
                <label htmlFor={`qb-map-${index}`} className="text-sm font-medium break-words">{name}</label>
                <select id={`qb-map-${index}`} className="w-full rounded-md border bg-background p-2 text-sm" value={qbMappings[name] ?? ""} disabled={qbUpload.isPending} onChange={event => setQbMappings(current => ({ ...current, [name]: event.target.value }))}>
                  <option value="">Skip this item</option>
                  {mappingSkus?.filter(sku => sku.isActive).map(sku => <option key={sku.id} value={sku.id}>{sku.name}</option>)}
                </select>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={qbUpload.isPending} onClick={() => setPendingQb(null)}>Cancel upload</Button>
            <Button disabled={qbUpload.isPending || !mappingSkus} onClick={() => {
              if (!pendingQb) return;
              qbUpload.mutate({ ...pendingQb, skipUnmapped: true, mappings: Object.entries(qbMappings).filter(([, id]) => id).map(([name, id]) => ({ name, skuId: Number(id) })) });
            }}>{qbUpload.isPending ? "Processing…" : "Save mappings & finish upload"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(pendingDistru)} onOpenChange={open => {
        if (!open && !distruUpload.isPending) setPendingDistru(null);
      }}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Match Distru products</DialogTitle>
            <DialogDescription>
              {pendingDistru?.report.startDate} to {pendingDistru?.report.endDate}
              {" · "}{pendingDistru?.report.days} calendar days.
              Select a tracker SKU for each product you want to include. Matches are saved for future Distru uploads.
              Previously calculated velocities for SKUs left out of the report are reset to zero.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {unmatchedDistruNames.map((name, index) => (
              <div key={name} className="space-y-1">
                <label htmlFor={`distru-map-${index}`} className="block text-sm font-medium break-words">{name}</label>
                <p className="text-xs text-muted-foreground">
                  {pendingDistru?.report.unmatchedRows.filter(row => row.name === name)
                    .map(row => `${row.code} · ${row.quantity.toLocaleString()} sold`).join(", ")}
                </p>
                <select
                  id={`distru-map-${index}`}
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={Object.hasOwn(distruMappings, name) ? distruMappings[name] : ""}
                  disabled={distruUpload.isPending}
                  onChange={event => setDistruMappings(current => ({ ...current, [name]: event.target.value }))}
                >
                  <option value="">Skip this product</option>
                  {mappingSkus?.filter(sku => sku.isActive).map(sku => (
                    <option key={sku.id} value={sku.id}>{sku.name}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={distruUpload.isPending} onClick={() => setPendingDistru(null)}>Cancel upload</Button>
            <Button disabled={distruUpload.isPending || !mappingSkus} onClick={() => {
              if (!pendingDistru) return;
              const { fileName, fileBase64 } = pendingDistru;
              const mappings = Object.entries(distruMappings).filter(([, id]) => id)
                .map(([name, id]) => ({ name, skuId: Number(id) }));
              distruUpload.mutate({ fileName, fileBase64, mappings, skipUnmapped: true });
            }}>
              {distruUpload.isPending ? "Processing…" : "Save matches & apply report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(pendingMetrcUpload)}
        onOpenChange={open => {
          if (!open && !metrcUpload.isPending) setPendingMetrcUpload(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add new SKUs from METRC?</AlertDialogTitle>
            <AlertDialogDescription>
              METRC found item names that are not currently in your SKU list.
              Approving will create them as active SKUs and finish the inventory
              upload.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-56 overflow-y-auto rounded-md border bg-muted/30 p-3">
            <ul className="space-y-2 text-sm">
              {pendingMetrcUpload?.newSkuNames.map(name => (
                <li
                  key={name}
                  className="break-words font-medium text-foreground"
                >
                  {name}
                </li>
              ))}
            </ul>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                setPendingMetrcUpload(null);
                setMetrcFile(null);
                toast.info("METRC upload cancelled. No new SKUs were added.");
              }}
            >
              No, cancel upload
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmNewMetrcSkus}
              disabled={metrcUpload.isPending}
            >
              Yes, add SKUs
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
          Upload Data
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Upload METRC exports, inventory snapshots, and sales data.
        </p>
      </div>

      <section aria-labelledby="distru-upload-title">
        <Card className="border-primary/30">
          <CardHeader>
            <h2 id="distru-upload-title" className="flex items-center gap-2 text-lg font-semibold">
              <BookOpen className="h-5 w-5 text-primary" aria-hidden="true" />
              Distru Data PDF
            </h2>
            <p id="distru-upload-description" className="text-sm text-muted-foreground">
              Upload a Distru Sales by Product report to calculate units sold per calendar day.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              aria-labelledby="distru-upload-title"
              aria-describedby="distru-upload-description"
              className="block w-full min-w-0 rounded-md border bg-background p-2 text-sm file:mr-3 file:font-medium sm:flex-1"
              type="file"
              accept=".pdf,application/pdf"
              ref={distruRef}
              disabled={distruUpload.isPending}
              onChange={event => setDistruFile(event.target.files?.[0] ?? null)}
            />
            <Button
              onClick={handleDistruUpload}
              disabled={!distruFile || distruUpload.isPending || Boolean(pendingDistru)}
            >
              {distruUpload.isPending ? "Processing…" : "Upload Distru PDF"}
            </Button>
          </CardContent>
        </Card>
      </section>

      {/* METRC Upload - Primary */}
      <Card className="border-primary/30">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            METRC Export
            <Badge variant="default" className="text-xs ml-2">
              Recommended
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Upload your METRC "Packages - Active" export (.xlsx). The parser
            automatically identifies finished goods, separates available
            inventory from work-in-progress, and maps METRC item names to your
            SKUs.
          </p>
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-3">
              <Input
                ref={metrcRef}
                aria-label="METRC Packages export"
                type="file"
                accept=".xlsx,.xls"
                disabled={metrcUpload.isPending || Boolean(pendingMetrcUpload)}
                onChange={event => {
                  setMetrcFile(event.target.files?.[0] ?? null);
                  setMetrcResult(null);
                }}
              />
              <Button
                onClick={handleMetrcUpload}
                disabled={!metrcFile || roomControlsDisabled || roomsChanged || rooms.length === 0}
                className="w-full"
              >
                {metrcUpload.isPending ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Parsing METRC data…</>
                ) : "Upload METRC Export"}
              </Button>
              {roomsChanged && <p className="text-xs text-muted-foreground">Save or discard room changes before uploading.</p>}
            </div>

            <section aria-labelledby="metrc-rooms-title" className="min-w-0 space-y-3">
              <div>
                <h2 id="metrc-rooms-title" className="text-sm font-semibold">Rooms included in inventory</h2>
                <p className="text-xs text-muted-foreground">Saved changes apply to future METRC uploads.</p>
              </div>
              <div className="h-40 overflow-y-auto rounded-md border px-3">
                {metrcRooms.isError && <p className="py-2 text-sm text-destructive">Could not load METRC rooms.</p>}
                {metrcRooms.isPending && <p className="py-2 text-sm text-muted-foreground">Loading rooms…</p>}
                {metrcRooms.data && rooms.length === 0 && (
                  <p className="py-2 text-sm text-muted-foreground">Add a room to enable METRC uploads.</p>
                )}
                <ul className="divide-y">
                  {rooms.map(room => (
                    <li key={room} className="flex min-h-9 items-center justify-between gap-2 py-1 text-sm">
                      <span className="min-w-0 break-words">{room}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        aria-label={`Remove ${room}`}
                        disabled={roomControlsDisabled}
                        onClick={() => setRoomDraft(rooms.filter(name => name !== room))}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
              <form className="flex gap-2" onSubmit={event => {
                event.preventDefault();
                const name = newRoom.trim();
                if (roomControlsDisabled || !name) return;
                if (rooms.some(room => metrcRoomKey(room) === metrcRoomKey(name))) {
                  toast.error("This room is already included.");
                  return;
                }
                setRoomDraft([...rooms, name]);
                setNewRoom("");
              }}>
                <Input
                  aria-label="METRC room name"
                  placeholder="Enter a METRC room name"
                  value={newRoom}
                  maxLength={250}
                  disabled={roomControlsDisabled}
                  onChange={event => setNewRoom(event.target.value)}
                />
                <Button type="submit" variant="outline" disabled={roomControlsDisabled || !newRoom.trim()}>Add room</Button>
              </form>
              {roomsChanged && (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={roomControlsDisabled} onClick={() => saveRooms.mutate(rooms)}>Save rooms</Button>
                  <Button variant="ghost" disabled={roomControlsDisabled} onClick={() => setRoomDraft(null)}>Discard changes</Button>
                </div>
              )}
            </section>
          </div>
          <ValidationReport validation={metrcValidation} />
        </CardContent>
      </Card>

      {/* METRC Parse Results */}
      {metrcResult && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckCircle className="h-5 w-5 text-primary" />
              METRC Parse Results
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-foreground">
                  {metrcResult.totalRows}
                </p>
                <p className="text-xs text-muted-foreground">Total Rows</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-primary">
                  {metrcResult.matchedItems}
                </p>
                <p className="text-xs text-muted-foreground">SKUs Matched</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-foreground">
                  {metrcResult.includedRows}
                </p>
                <p className="text-xs text-muted-foreground">Rows Included</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-muted-foreground">
                  {metrcResult.excludedRows}
                </p>
                <p className="text-xs text-muted-foreground">Rows Excluded</p>
              </div>
            </div>

            {/* Parsed Items Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="pb-3 font-medium text-muted-foreground">
                      SKU
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      <span className="flex items-center justify-end gap-1">
                        <Package className="h-3.5 w-3.5" />
                        Available
                      </span>
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      WIP
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {metrcResult.parsedItems.map((item, i) => (
                    <tr
                      key={i}
                      className="border-b last:border-0 hover:bg-muted/30"
                    >
                      <td className="py-3 font-medium text-foreground">
                        {item.skuName}
                      </td>
                      <td className="py-3 text-right tabular-nums font-medium text-primary">
                        {item.available.toLocaleString()}
                      </td>
                      <td className="py-3 text-right tabular-nums text-amber-600">
                        {item.wip > 0 ? item.wip.toLocaleString() : "—"}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {(item.available + item.wip).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 sm:hidden">
              {metrcResult.parsedItems.map((item, i) => (
                <div key={i} className="rounded-lg border p-3 space-y-2">
                  <div className="font-medium text-sm text-foreground break-words">
                    {item.skuName}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="block text-muted-foreground">
                        Available
                      </span>
                      <span className="tabular-nums font-medium text-primary">
                        {item.available.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="block text-muted-foreground">WIP</span>
                      <span className="tabular-nums text-amber-600">
                        {item.wip > 0 ? item.wip.toLocaleString() : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-muted-foreground">Total</span>
                      <span className="tabular-nums">
                        {(item.available + item.wip).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Unmatched warnings */}
            {metrcResult.unmatchedNames.length > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                      Unmatched SKUs
                    </p>
                    <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                      These items were parsed but could not be matched to
                      existing SKUs. You may need to add them in SKU Management.
                    </p>
                    <ul className="mt-2 space-y-1">
                      {metrcResult.unmatchedNames.map((name, i) => (
                        <li
                          key={i}
                          className="break-words text-xs text-amber-700 dark:text-amber-300"
                        >
                          {name}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {metrcResult.unmatchedRows.length > 0 && (
              <div className="bg-muted/50 rounded-lg p-4">
                <p className="text-sm font-medium text-muted-foreground mb-2">
                  Unmatched METRC Rows
                </p>
                <div className="space-y-1">
                  {metrcResult.unmatchedRows.map((row, i) => (
                    <p
                      key={i}
                      className="break-words text-xs text-muted-foreground"
                    >
                      "{row.item}" (qty: {row.qty}) — {row.reason}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Legacy Inventory Upload */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-primary" />
              Inventory Snapshot (Manual)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Upload a custom inventory report (.xlsx) if not using METRC
              export.
            </p>
            <div
              className="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
              onClick={() => invRef.current?.click()}
            >
              <input
                ref={invRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={e => setInventoryFile(e.target.files?.[0] ?? null)}
              />
              {inventoryFile ? (
                <div className="flex items-center justify-center gap-2">
                  <FileSpreadsheet className="h-5 w-5 text-primary" />
                  <span className="text-sm font-medium text-foreground">
                    {inventoryFile.name}
                  </span>
                </div>
              ) : (
                <div>
                  <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  <p className="text-sm text-muted-foreground">
                    Click to select an inventory spreadsheet
                  </p>
                </div>
              )}
            </div>
            <Button
              onClick={handleInventoryUpload}
              disabled={!inventoryFile || inventoryUpload.isPending}
              className="w-full"
            >
              {inventoryUpload.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 mr-2" />
                  Upload Inventory
                </>
              )}
            </Button>
            <ValidationReport validation={invValidation} />
          </CardContent>
        </Card>

        {/* QuickBooks Sales Upload */}
        <Card className="border-primary/30">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-primary" />
              QuickBooks Sales Export
              <Badge variant="default" className="text-xs ml-2">
                Recommended
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Upload your QuickBooks "Sales by Product/Service Summary" export
              (.xlsx). You can also pull and upload the "Sales by
              Product/Service Detail" report. The parser maps QB product names
              to app SKUs, excludes Pheotera and samples, then AI calculates
              daily velocity.
            </p>
            <div
              className="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
              onClick={() => qbRef.current?.click()}
            >
              <input
                ref={qbRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={e => {
                  setQbFile(e.target.files?.[0] ?? null);
                  setQbParseResult(null);
                }}
              />
              {qbFile ? (
                <div className="flex items-center justify-center gap-2">
                  <FileSpreadsheet className="h-5 w-5 text-primary" />
                  <span className="text-sm font-medium text-foreground">
                    {qbFile.name}
                  </span>
                </div>
              ) : (
                <div>
                  <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  <p className="text-sm text-muted-foreground">
                    Click to select a QuickBooks sales export
                  </p>
                </div>
              )}
            </div>
            <Button
              onClick={handleQbUpload}
              disabled={!qbFile || qbUpload.isPending || Boolean(pendingQb)}
              className="w-full"
            >
              {qbUpload.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Parsing & Analyzing...
                </>
              ) : (
                <>
                  <BookOpen className="h-4 w-4 mr-2" />
                  Upload QuickBooks Export
                </>
              )}
            </Button>
            <ValidationReport validation={qbValidation} />
          </CardContent>
        </Card>

        {/* Legacy Sales Upload */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" />
              Sales Data (Other Format)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Upload a non-QuickBooks sales spreadsheet (.xlsx). AI will analyze
              the data and calculate daily velocity.
            </p>
            <div
              className="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
              onClick={() => salesRef.current?.click()}
            >
              <input
                ref={salesRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={e => setSalesFile(e.target.files?.[0] ?? null)}
              />
              {salesFile ? (
                <div className="flex items-center justify-center gap-2">
                  <FileSpreadsheet className="h-5 w-5 text-primary" />
                  <span className="text-sm font-medium text-foreground">
                    {salesFile.name}
                  </span>
                </div>
              ) : (
                <div>
                  <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  <p className="text-sm text-muted-foreground">
                    Click to select a sales spreadsheet
                  </p>
                </div>
              )}
            </div>
            <Button
              onClick={handleSalesUpload}
              disabled={!salesFile || salesUpload.isPending}
              className="w-full"
            >
              {salesUpload.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Analyzing with AI...
                </>
              ) : (
                <>
                  <TrendingUp className="h-4 w-4 mr-2" />
                  Upload & Analyze
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>

      {distruAnalysis && (
        <Card>
          <CardHeader><CardTitle className="text-lg">Distru Velocity Results</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {distruAnalysis.startDate} to {distruAnalysis.endDate} · {distruAnalysis.days} calendar days
            </p>
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left">
                <th scope="col" className="pb-2">SKU</th>
                <th scope="col" className="pb-2 text-right">Qty sold</th>
                <th scope="col" className="pb-2 text-right">Units/day</th>
              </tr></thead>
              <tbody>
                {distruAnalysis.velocities.map(row => (
                  <tr key={row.skuName} className="border-b">
                    <td className="py-2">{row.skuName}</td>
                    <td className="py-2 text-right tabular-nums">{row.totalUnits.toLocaleString()}</td>
                    <td className="py-2 text-right tabular-nums">{row.dailyVelocity.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {distruAnalysis.unmatchedRows.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Skipped products · {distruAnalysis.unmatchedRows.map(row => row.name).join(", ")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* QB Parse Results */}
      {qbParseResult && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-primary" />
              QuickBooks Parse Results
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-foreground">
                  {qbParseResult.totalRows}
                </p>
                <p className="text-xs text-muted-foreground">Total Rows</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-primary">
                  {qbParseResult.matchedItems}
                </p>
                <p className="text-xs text-muted-foreground">SKUs Matched</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-muted-foreground">
                  {qbParseResult.excludedRows}
                </p>
                <p className="text-xs text-muted-foreground">Rows Excluded</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-foreground">
                  {qbParseResult.months?.length ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">Months Detected</p>
              </div>
            </div>
            {qbParseResult.unmatchedRows?.length > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                      Unmatched QB Products
                    </p>
                    <ul className="mt-2 space-y-1">
                      {qbParseResult.unmatchedRows.map((row, i) => (
                        <li
                          key={i}
                          className="break-words text-xs text-amber-700 dark:text-amber-300"
                        >
                          "{row.name}" — {row.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* AI Analysis Results */}
      {aiAnalysis && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckCircle className="h-5 w-5 text-primary" />
              AI Velocity Analysis Results
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground mb-4">
              {aiAnalysis.summary}
            </p>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="pb-3 font-medium text-muted-foreground">
                      SKU
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      Velocity
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      Months
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground text-right">
                      Total Units
                    </th>
                    <th className="pb-3 font-medium text-muted-foreground">
                      Notes
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {aiAnalysis.velocities?.map((v, i) => (
                    <tr
                      key={i}
                      className="border-b last:border-0 hover:bg-muted/30"
                    >
                      <td className="py-3 font-medium text-foreground">
                        {v.skuName}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {v.dailyVelocity.toFixed(1)}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {v.monthsAnalyzed}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {v.totalUnits.toLocaleString()}
                      </td>
                      <td className="py-3 text-muted-foreground text-xs">
                        {v.notes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile card layout */}
            <div className="md:hidden space-y-2">
              {aiAnalysis.velocities?.map((v, i) => (
                <div key={i} className="border rounded-lg p-2.5 space-y-2">
                  <div className="font-medium text-sm">{v.skuName}</div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground block">
                        Vel/Day
                      </span>
                      <span className="tabular-nums">
                        {v.dailyVelocity.toFixed(1)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">
                        Months
                      </span>
                      <span className="tabular-nums">{v.monthsAnalyzed}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Total</span>
                      <span className="tabular-nums">
                        {v.totalUnits.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  {v.notes && (
                    <div className="text-[10px] text-muted-foreground">
                      {v.notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Upload History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Inventory Upload History
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!snapshots?.length ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No inventory uploads yet.
              </p>
            ) : (
              <div className="space-y-2">
                {snapshots.map(s => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-2 py-2 border-b last:border-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-foreground sm:truncate">
                        {s.fileName || "Unnamed upload"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(s.snapshotDate), "MMM d, yyyy h:mm a")}
                      </p>
                    </div>
                    <Badge variant="outline" className="w-fit text-xs">
                      {String(s.fileName ?? "").startsWith("[METRC]")
                        ? "METRC"
                        : "Manual"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sales Upload History</CardTitle>
          </CardHeader>
          <CardContent>
            {!salesUploads?.length ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No sales uploads yet.
              </p>
            ) : (
              <div className="space-y-2">
                {salesUploads.map(s => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-2 py-2 border-b last:border-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-foreground sm:truncate">
                        {s.fileName || "Unnamed upload"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(s.createdAt), "MMM d, yyyy h:mm a")}
                      </p>
                    </div>
                    <Badge
                      variant={
                        s.status === "completed"
                          ? "default"
                          : s.status === "failed"
                            ? "destructive"
                            : "outline"
                      }
                      className="w-fit text-xs"
                    >
                      {s.status === "completed" && (
                        <CheckCircle className="h-3 w-3 mr-1" />
                      )}
                      {s.status === "failed" && (
                        <XCircle className="h-3 w-3 mr-1" />
                      )}
                      {s.id === activeSalesUpload?.id ? "Active velocity report" : s.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
