"use client";
import { FileCheck, LocateFixed, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { CITIES, cityByName, onboardingSchema } from "@rentsathi/shared";
import { useI18n } from "@/components/i18n-provider";
import { Track } from "@/components/track";
import { StatusBadge } from "@/components/workspace/status-badge";
import { Alert, Button, Card, Field, FileButton, inputStyles, PageLoading, RequiredMark } from "@/components/ui";
import { api } from "@/lib/api";
import { applyServerErrors, useMe, useRefreshMe } from "@/lib/auth";
import { uploadFile, useOrg, type Org } from "@/lib/owner";

export default function OwnerStartPage() {
  return <Start />;
}

function Start() {
  const { t } = useI18n();
  const { org, isPending, isError, refetch } = useOrg();
  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (isError) return <Button variant="ghost" onClick={() => refetch()}>{t("common.retry")}</Button>;
  return (
    <div className="rs-page space-y-5">
      <header className="rs-page-head">
        <div><h1 className="rs-workspace-title">{t("onb.title")}</h1><p>{t("onb.intro")}</p></div>
        {org && <StatusBadge status={org.approvalStatus} prefix="approval" />}
      </header>
      <Track label={t("onb.title")} steps={[t("onb.step.profile"), t("onb.step.docs"), t("onb.step.review"), t("onb.step.live")]}
        at={!org ? 0 : org.approvalStatus === "SUBMITTED" ? 2 : org.approvalStatus === "APPROVED" ? 3 : 1} done={org?.approvalStatus === "APPROVED"} />
      {org ? <Existing org={org} /> : <CreateForm />}
    </div>
  );
}

type Form = z.input<typeof onboardingSchema>;

function CreateForm() {
  const { t } = useI18n();
  const me = useMe().data!;
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [error, setErr] = useState<string | null>(null);
  const [gps, setGps] = useState<"none" | "ok" | "denied">("none");
  const f = useForm<Form>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: {
      ownerType: "INDIVIDUAL", contactEmail: me.email,
      branch: { name: "Main", city: "Lahore", latitude: CITIES[1].lat, longitude: CITIES[1].lng, serviceRadiusKm: 15 },
    },
  });
  const err = f.formState.errors;

  const onCity = (name: string) => {
    const c = cityByName(name);
    if (c && gps !== "ok") {
      f.setValue("branch.latitude", c.lat);
      f.setValue("branch.longitude", c.lng);
    }
  };
  const locate = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        f.setValue("branch.latitude", +p.coords.latitude.toFixed(5));
        f.setValue("branch.longitude", +p.coords.longitude.toFixed(5));
        setGps("ok");
      },
      () => setGps("denied"),
    );

  const onSubmit = f.handleSubmit(async (v) => {
    setErr(null);
    try {
      await api("/owner/organizations", { method: "POST", body: JSON.stringify(v) });
      await Promise.all([qc.invalidateQueries({ queryKey: ["orgs"] }), refreshMe()]);
    } catch (e) {
      setErr(applyServerErrors(e, f.setError));
    }
  });

  return (
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="space-y-4">
        <Field required label={t("onb.name")} {...f.register("name")} error={err.name?.message} />
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t("onb.type")}<RequiredMark /></legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {(["INDIVIDUAL", "BUSINESS"] as const).map((v) => (
              <label key={v} className="rs-choice font-semibold">
                <input type="radio" value={v} {...f.register("ownerType")} />
                {t(v === "INDIVIDUAL" ? "onb.individual" : "onb.business")}
              </label>
            ))}
          </div>
        </fieldset>
        <Field required label={t("onb.contactEmail")} type="email" dir="ltr" {...f.register("contactEmail")} error={err.contactEmail?.message} />
        <Field required label={t("onb.contactPhone")} type="tel" dir="ltr" placeholder="0300 1234567" {...f.register("contactPhone")} error={err.contactPhone?.message} />
        </Card>
        <Card>
        <fieldset className="space-y-4">
          <legend className="mb-4 font-heading font-bold">{t("onb.branch")}</legend>
          <Field required label={t("onb.branchName")} {...f.register("branch.name")} error={err.branch?.name?.message} />
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("onb.city")}<RequiredMark /></span>
            <select {...f.register("branch.city", { onChange: (e) => onCity(e.target.value) })} className={inputStyles}>
              {CITIES.map((c) => <option key={c.slug} value={c.nameEn}>{c.nameEn}</option>)}
            </select>
            {err.branch?.city && <span className="text-danger">{err.branch.city.message}</span>}
          </label>
          <Field required label={t("onb.area")} {...f.register("branch.area")} error={err.branch?.area?.message} />
          <Field required label={t("onb.address")} {...f.register("branch.addressLine")} error={err.branch?.addressLine?.message} />
          <Field required label={t("onb.radius")} type="number" min={1} max={200} dir="ltr" {...f.register("branch.serviceRadiusKm", { valueAsNumber: true })} error={err.branch?.serviceRadiusKm?.message} />
          <div className="space-y-1 text-sm">
            <Button type="button" variant="ghost" onClick={locate}><LocateFixed size={17} aria-hidden />{t("onb.useLocation")}</Button>
            <p className="text-muted" dir="ltr">{f.watch("branch.latitude")}, {f.watch("branch.longitude")}</p>
            <p className={gps === "ok" ? "text-success" : "text-pending"}>{gps === "ok" ? t("onb.gotLocation") : t("onb.cityCentre")}</p>
          </div>
        </fieldset>
        </Card>
        </div>
        <Button type="submit" size="large" loading={f.formState.isSubmitting}>{t("onb.create")}</Button>
      </form>
  );
}

function Existing({ org }: { org: Org }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [kind, setKind] = useState("identity");
  const [error, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["orgs"] });

  const upload = useMutation({
    mutationFn: (file: File) => uploadFile(`/owner/organizations/${org.id}/files?kind=${kind}`, file),
    onSuccess: refresh,
    onError: (e: Error) => setErr(e.message),
  });
  const submit = useMutation({
    mutationFn: () => api(`/owner/organizations/${org.id}/submit`, { method: "POST" }),
    onSuccess: refresh,
    onError: (e: Error) => setErr(e.message),
  });
  const editable = org.role === "OWNER" && (org.approvalStatus === "DRAFT" || org.approvalStatus === "REJECTED");
  const b = org.branches[0];

  return (
    <div className="space-y-4">
      {org.approvalStatus === "REJECTED" && <Alert tone="error"><strong>{t("onb.rejected")}</strong> {org.rejectionReason}</Alert>}
      {org.approvalStatus === "SUBMITTED" && <Alert tone="pending">{t("onb.submitted")}</Alert>}
      {org.approvalStatus === "APPROVED" && (
        <Alert tone="success">
          {t("onb.approved")} <Link href="/owner/inventory" className="underline">{t("onb.goInventory")}</Link>
        </Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}

      <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card className="space-y-2">
        <h2 className="text-xl font-bold">{org.name}</h2>
        <p className="text-sm text-muted">{t(org.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")} · <span dir="ltr">{org.contactPhone}</span></p>
        {b && <p className="text-sm">{b.name}: {b.area}, {b.city}</p>}
      </Card>
      {org.role === "OWNER" && (
        <Card className="space-y-4">
          <h2 className="font-bold">{t("onb.docs")}</h2>
          <p className="text-sm text-muted">{t("onb.docsHint")}</p>
          <ul className="space-y-2 text-sm">
            {org.verificationFiles.map((v) => (
              <li key={v.id} className="flex items-center gap-2 rounded-xl bg-canvas px-3.5 py-2.5 font-medium"><FileCheck size={17} className="text-primary" aria-hidden />{t(`onb.kind.${v.kind}` as never)} · {(v.sizeBytes / 1024).toFixed(0)} KB</li>
            ))}
          </ul>
          {editable && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="block min-w-0 space-y-1.5 text-sm">
                <span className="block font-semibold">{t("onb.docKind")}<RequiredMark /></span>
                <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputStyles}>
                  {["identity", "business_registration", "utility_bill", "other"].map((k) => <option key={k} value={k}>{t(`onb.kind.${k}` as never)}</option>)}
                </select>
              </label>
              <FileButton accept="application/pdf,image/jpeg,image/png"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) { setErr(null); upload.mutate(file); } e.target.value = ""; }}>
                <Upload size={17} aria-hidden />{upload.isPending ? t("common.loading") : t("onb.upload")}
              </FileButton>
            </div>
          )}
          {editable && (
            <Button onClick={() => { setErr(null); submit.mutate(); }} loading={submit.isPending}>{t("onb.submit")}</Button>
          )}
        </Card>
      )}
      </div>
    </div>
  );
}
