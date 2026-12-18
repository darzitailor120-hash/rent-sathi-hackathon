"use client";

import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import * as Tabs from "@radix-ui/react-tabs";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Check, ChevronDown, CircleHelp, Command, LayoutGrid, Menu, SlidersHorizontal, X } from "lucide-react";
import dynamic from "next/dynamic";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useState, type ReactNode } from "react";
import type { DateRange } from "react-day-picker";
import { toast } from "sonner";
import { Drawer } from "vaul";
import { localeDirection } from "@rentsathi/shared";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitch } from "@/components/language-switch";
import { ThemeSwitch } from "@/components/theme-switch";
import { Alert, Card } from "@/components/ui";
import { Button, LoadingButton } from "@/components/ui/button";
import { ConfirmationDialog, dialogOverlay, dialogPanel } from "@/components/ui/confirmation-dialog";
import { AppSelect, CheckControl, FormField, PasswordInput, SearchInput, SwitchControl, Textarea, TextInput, popoverStyles } from "@/components/ui/controls";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { ImageGallery } from "@/components/ui/image-gallery";
import { Reveal } from "@/components/ui/motion";
import { Sheet } from "@/components/ui/sheet";
import { EmptyState, ProgressBar, Skeleton, StatusBadge } from "@/components/ui/surfaces";
import cover from "../../../public/marketplace/hero.webp";
import speaker from "../../../../backend/prisma/demo-media/jbl-partybox-pair-bwp.webp";
import camera from "../../../../backend/prisma/demo-media/sony-a7iii-kit-lhr.webp";

const PreviewChart = dynamic(() => import("./preview-chart"), { ssr: false, loading: () => <Skeleton className="h-56" /> });
const views = ["foundations", "controls", "data"] as const;
const variants = ["primary", "secondary", "ghost", "outline", "subtle", "danger", "link"] as const;
const sampleDate = new Date(2026, 11, 17);
const palette = [
  ["Canvas", "پس منظر", "--rs-canvas"], ["Surface", "سطح", "--rs-surface"], ["Ink", "متن", "--rs-ink"],
  ["Primary", "بنیادی", "--rs-primary"], ["Secondary", "ثانوی", "--rs-secondary"], ["Success", "کامیابی", "--rs-brand-success"],
  ["Warning", "تنبیہ", "--rs-brand-warning"], ["Error", "خرابی", "--rs-brand-error"], ["Information", "معلومات", "--rs-brand-info"],
] as const;
type Translate = (en: string, ur: string) => string;

export function Preview() {
  const { locale } = useI18n();
  const tr: Translate = (en, ur) => locale === "ur" ? ur : en;
  const dir = localeDirection(locale);
  const [view, setView] = useQueryState("view", parseAsStringLiteral(views).withDefault("foundations"));

  return <div className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line bg-surface p-4 sm:p-6">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-primary">RentSathi AI</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">{tr("UI foundation", "انٹرفیس کی بنیاد")}</h1>
        <p className="mt-2 text-sm text-muted">{tr("Development preview using local sample data.", "مقامی مثالی ڈیٹا کے ساتھ ڈیولپمنٹ پیش منظر۔")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2"><LanguageSwitch /><ThemeSwitch /></div>
    </header>

    <Tabs.Root value={view} dir={dir} onValueChange={(value) => {
      const next = views.find((option) => option === value);
      if (next) void setView(next);
    }}>
      <Tabs.List aria-label={tr("Preview sections", "پیش منظر کے حصے")} className="mb-5 flex flex-wrap gap-1 rounded-xl border border-line bg-surface p-1">
        {[
          ["foundations", tr("Foundations", "بنیاد")],
          ["controls", tr("Controls and overlays", "کنٹرولز اور اوورلے")],
          ["data", tr("Data and media", "ڈیٹا اور میڈیا")],
        ].map(([key, label]) => <Tabs.Trigger key={key} value={key}
          className="min-h-11 min-w-0 rounded-lg px-3 text-start text-sm font-semibold text-muted hover:text-ink data-[state=active]:bg-accent data-[state=active]:text-ink">{label}</Tabs.Trigger>)}
      </Tabs.List>
      <Tabs.Content value="foundations" className="space-y-4"><Foundations tr={tr} dir={dir} /></Tabs.Content>
      <Tabs.Content value="controls" className="space-y-4"><Controls tr={tr} dir={dir} /></Tabs.Content>
      <Tabs.Content value="data" className="space-y-4"><Data tr={tr} dir={dir} /></Tabs.Content>
    </Tabs.Root>
  </div>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <Card className="min-w-0 space-y-4">
    <h2 className="text-xl font-bold tracking-tight">{title}</h2>
    {children}
  </Card>;
}

function Foundations({ tr, dir }: { tr: Translate; dir: "ltr" | "rtl" }) {
  const [animation, play] = useState(0);
  return <>
    <Panel title={tr("Color palette", "رنگوں کا مجموعہ")}>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {palette.map(([en, ur, token]) => <li key={token} className="min-w-0 overflow-hidden rounded-xl border border-line">
          <div className="h-14" style={{ background: `var(${token})` }} />
          <p className="p-2 text-sm font-medium">{tr(en, ur)}</p>
        </li>)}
      </ul>
    </Panel>
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <Panel title={tr("Typography", "خط اور تحریر")}>
        <p className="font-heading text-3xl leading-tight font-bold">{tr("Find the right equipment.", "موزوں سامان تلاش کریں۔")}</p>
        <p className="text-muted">{tr("Equipment for workshops, events, and everyday projects.", "ورکشاپ، تقریب اور روزمرہ کاموں کے لیے سامان۔")}</p>
        <bdi className="font-mono text-sm">RS-0428 · PKR 5,000</bdi>
      </Panel>
      <Panel title={tr("Buttons", "بٹن")}>
        <div className="flex flex-wrap gap-2">
          {variants.map((variant, index) => {
            const label = [
              tr("Primary", "بنیادی"), tr("Secondary", "ثانوی"), tr("Ghost", "سادہ"), tr("Outline", "حاشیہ"),
              tr("Subtle", "ہلکا"), tr("Danger", "خطرہ"), tr("Link", "لنک"),
            ][index];
            return <Button key={variant} variant={variant} onClick={() => toast(label)}>{label}</Button>;
          })}
          <LoadingButton loading>{tr("Loading", "لوڈ ہو رہا ہے")}</LoadingButton>
          <Tooltip.Root>
            <Tooltip.Trigger asChild><Button size="icon" variant="ghost" aria-label={tr("Button help", "بٹن کی مدد")}><CircleHelp size={18} aria-hidden /></Button></Tooltip.Trigger>
            <Tooltip.Portal><Tooltip.Content sideOffset={8} className="z-50 max-w-[calc(100vw-2rem)] rounded-lg bg-ink px-3 py-2 text-sm text-surface">{tr("Icon buttons have accessible labels.", "آئیکن بٹن قابل رسائی لیبل رکھتے ہیں۔")}</Tooltip.Content></Tooltip.Portal>
          </Tooltip.Root>
        </div>
      </Panel>
      <Panel title={tr("Cards and states", "کارڈ اور حالتیں")}>
        <div className="flex flex-wrap gap-2">
          <StatusBadge tone="success">{tr("Ready", "تیار")}</StatusBadge><StatusBadge tone="pending">{tr("Pending", "زیرِ التوا")}</StatusBadge>
          <StatusBadge tone="danger">{tr("Failed", "ناکام")}</StatusBadge><StatusBadge tone="info">{tr("Information", "معلومات")}</StatusBadge>
        </div>
        <ProgressBar value={62} label={tr("Upload progress", "اپ لوڈ کی پیش رفت")} />
        <EmptyState title={tr("No results", "کوئی نتیجہ نہیں")} description={tr("This is how an empty list looks.", "خالی فہرست اس طرح نظر آتی ہے۔")} />
        <Alert tone="error">{tr("Sample error message.", "خرابی کا مثالی پیغام۔")}</Alert>
      </Panel>
      <Panel title={tr("Motion and loading", "حرکت اور لوڈنگ")}>
        <Button variant="outline" onClick={() => play((value) => value + 1)}>{tr("Replay transitions", "حرکت دہرائیں")}</Button>
        <div className="grid grid-cols-2 gap-2">
          {(["fade", "up", "down", "start", "end", "scale"] as const).map((kind, index) => <Reveal key={`${animation}-${kind}`} kind={kind} direction={dir} index={index}>
            <p className="rounded-lg bg-accent px-2 py-2 text-sm font-medium">{[tr("Fade", "آہستہ نمودار"), tr("Up", "اوپر"), tr("Down", "نیچے"), tr("Start", "ابتدا"), tr("End", "اختتام"), tr("Scale", "سائز")][index]}</p>
          </Reveal>)}
        </div>
        <div className="space-y-2"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-3 w-1/2" /></div>
      </Panel>
    </div>
  </>;
}

function Controls({ tr, dir }: { tr: Translate; dir: "ltr" | "rtl" }) {
  const [saved, setSaved] = useState(false);
  const [error, showError] = useState(false);
  const title = tr("Sample confirmation", "مثالی تصدیق");
  const close = tr("Close", "بند کریں");
  const menuItem = "flex min-h-11 cursor-default items-center gap-2 rounded-lg px-3 text-sm outline-none data-[highlighted]:bg-accent";

  return <div className="grid min-w-0 gap-4 md:grid-cols-2">
    <Panel title={tr("Form controls", "فارم کنٹرولز")}>
      <form className="space-y-4" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
        showError(!name);
        if (name) toast.success(tr("Sample saved", "مثال محفوظ ہو گئی"));
      }}>
        <FormField label={tr("Equipment name", "سامان کا نام")} error={error ? tr("Enter a name.", "نام درج کریں۔") : undefined}>
          {(field) => <TextInput {...field} name="name" required placeholder={tr("Projector", "پروجیکٹر")} onChange={() => showError(false)} />}
        </FormField>
        <FormField label={tr("Search equipment", "سامان تلاش کریں")}>{(field) => <SearchInput {...field} />}</FormField>
        <FormField label={tr("Example password", "مثالی پاس ورڈ")}>
          {(field) => <PasswordInput {...field} autoComplete="off" showLabel={tr("Show password", "پاس ورڈ دکھائیں")} hideLabel={tr("Hide password", "پاس ورڈ چھپائیں")} />}
        </FormField>
        <FormField label={tr("Category", "زمرہ")}>{(field) => <AppSelect {...field} dir={dir} defaultValue="presentation" options={[
          { value: "presentation", label: tr("Presentation", "پریزنٹیشن") }, { value: "audio", label: tr("Audio", "آڈیو") },
        ]} />}</FormField>
        <FormField label={tr("Notes", "نوٹس")}>{(field) => <Textarea {...field} />}</FormField>
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><CheckControl defaultChecked />{tr("Include a carrying case", "کیس شامل کریں")}</label>
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><SwitchControl checked={saved} onCheckedChange={setSaved} />{tr("Save this preference", "ترجیح محفوظ کریں")}</label>
        <Button type="submit">{tr("Save example", "مثال محفوظ کریں")}</Button>
      </form>
    </Panel>

    <div className="min-w-0 space-y-4">
      <Panel title={tr("Navigation", "نیویگیشن")}>
        <nav aria-label={tr("Preview navigation", "مثالی نیویگیشن")} className="flex flex-wrap gap-1 text-sm">
          <Button asChild variant="subtle"><a href="/ui-preview"><LayoutGrid size={16} aria-hidden />{tr("Overview", "جائزہ")}</a></Button>
          <Dropdown.Root dir={dir}>
            <Dropdown.Trigger asChild><Button variant="ghost"><Menu size={16} aria-hidden />{tr("Browse", "دیکھیں")}<ChevronDown size={14} aria-hidden /></Button></Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content align="start" sideOffset={6} className={popoverStyles}>
                <Dropdown.Item asChild className={menuItem}><a href="/ui-preview?view=foundations">{tr("Foundations", "بنیاد")}</a></Dropdown.Item>
                <Dropdown.Item asChild className={menuItem}><a href="/ui-preview?view=data">{tr("Data and media", "ڈیٹا اور میڈیا")}</a></Dropdown.Item>
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
        </nav>
      </Panel>
      <Panel title={tr("Overlays", "اوورلے")}>
        <div className="flex flex-wrap gap-2">
          <Dialog.Root>
            <Dialog.Trigger asChild><Button variant="ghost">{tr("Open modal", "موڈل کھولیں")}</Button></Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className={dialogOverlay} />
              <Dialog.Content className={dialogPanel}>
                <Dialog.Title className="text-xl font-bold">{tr("Sample modal", "مثالی موڈل")}</Dialog.Title>
                <Dialog.Description className="my-3 text-sm text-muted">{tr("The modal traps focus and returns it when closed.", "موڈل توجہ برقرار رکھتا ہے اور بند ہونے پر واپس کرتا ہے۔")}</Dialog.Description>
                <Dialog.Close asChild><Button>{close}</Button></Dialog.Close>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <ConfirmationDialog trigger={<Button variant="ghost">{tr("Confirm action", "عمل کی تصدیق")}</Button>}
            title={title} description={tr("Confirm to show a local success notification.", "مقامی کامیابی کی اطلاع دیکھنے کے لیے تصدیق کریں۔")}
            cancelLabel={tr("Cancel", "منسوخ کریں")} confirmLabel={tr("Confirm", "تصدیق کریں")} onConfirm={() => toast.success(title)} />
          <Sheet title={tr("Filter sheet", "فلٹر شیٹ")} closeLabel={close} trigger={<Button variant="ghost"><SlidersHorizontal aria-hidden size={16} />{tr("Open sheet", "شیٹ کھولیں")}</Button>}>
            <label className="flex min-h-11 items-center gap-3"><CheckControl />{tr("Show pickup only", "صرف خود وصولی دکھائیں")}</label>
          </Sheet>
          <Drawer.Root>
            <Drawer.Trigger asChild><Button variant="ghost">{tr("Open drawer", "دراز کھولیں")}</Button></Drawer.Trigger>
            <Drawer.Portal>
              <Drawer.Overlay className={dialogOverlay} />
              <Drawer.Content className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[85dvh] max-w-xl overflow-y-auto rounded-t-3xl border border-line bg-surface px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-muted" aria-hidden />
                <div className="flex items-center justify-between gap-3">
                  <Drawer.Title className="text-lg font-bold">{tr("Sample drawer", "مثالی دراز")}</Drawer.Title>
                  <Drawer.Close asChild><Button variant="ghost" size="icon" aria-label={close}><X aria-hidden size={17} /></Button></Drawer.Close>
                </div>
                <Drawer.Description className="mt-3 text-sm text-muted">{tr("Use Escape or the close control to dismiss this drawer.", "بند کرنے کے لیے Escape یا بند کرنے کا بٹن استعمال کریں۔")}</Drawer.Description>
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>
          <Popover.Root>
            <Popover.Trigger asChild><Button variant="ghost"><Command aria-hidden size={16} />{tr("Popover", "پوپ اوور")}</Button></Popover.Trigger>
            <Popover.Portal><Popover.Content sideOffset={8} className="z-50 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-4 text-sm text-ink shadow-lg">
              {tr("A compact contextual panel.", "ایک مختصر متعلقہ پینل۔")}
            </Popover.Content></Popover.Portal>
          </Popover.Root>
        </div>
      </Panel>
      <Panel title={tr("Notifications", "اطلاعات")}>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => toast.success(tr("Sample saved", "مثال محفوظ ہو گئی"))}><Check size={16} aria-hidden />{tr("Show success", "کامیابی دکھائیں")}</Button>
          <Button variant="danger" onClick={() => toast.error(tr("Sample error", "مثالی خرابی"))}>{tr("Show error", "خرابی دکھائیں")}</Button>
        </div>
      </Panel>
    </div>
  </div>;
}

function Data({ tr, dir }: { tr: Translate; dir: "ltr" | "rtl" }) {
  const { locale } = useI18n();
  const [range, setRange] = useState<DateRange>();
  const week = [
    { label: tr("Mon", "پیر"), total: 6 }, { label: tr("Tue", "منگل"), total: 4 },
    { label: tr("Wed", "بدھ"), total: 7 }, { label: tr("Thu", "جمعرات"), total: 9 },
  ];
  return <div className="grid min-w-0 gap-4 md:grid-cols-2">
    <Panel title={tr("Chart and table", "چارٹ اور جدول")}>
      <PreviewChart data={week} />
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <caption className="sr-only">{tr("Sample weekly rentals", "ہفتہ وار مثالی کرائے")}</caption>
          <thead className="bg-canvas"><tr><th scope="col" className="p-2 text-start">{tr("Day", "دن")}</th><th scope="col" className="p-2 text-end">{tr("Rentals", "کرائے")}</th></tr></thead>
          <tbody>{week.map(({ label, total }) => <tr className="border-t border-line" key={label}>
            <th scope="row" className="p-2 text-start font-normal">{label}</th><td className="p-2 text-end"><bdi>{total}</bdi></td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
    <Panel title={tr("Calendar", "کیلنڈر")}>
      <DateRangePicker locale={locale} title={tr("Choose a sample range", "مثالی تاریخوں کا انتخاب کریں")} value={range} today={sampleDate} defaultMonth={sampleDate} onChange={setRange} />
      <p className="text-sm text-muted" role="status">
        {range?.from ? new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { dateStyle: "medium" }).formatRange(range.from, range.to ?? range.from) : tr("Any date", "کوئی بھی تاریخ")}
      </p>
    </Panel>
    <Panel title={tr("Image gallery", "تصویری گیلری")}>
      <ImageGallery dir={dir} label={tr("Example equipment photos", "سامان کی مثالی تصاویر")}
        previousLabel={tr("Previous photo", "پچھلی تصویر")} nextLabel={tr("Next photo", "اگلی تصویر")} images={[
          { src: cover, alt: tr("Equipment display", "سامان کی نمائش") },
          { src: camera, alt: tr("Camera and lens", "کیمرہ اور لینس") },
          { src: speaker, alt: tr("Pair of speakers", "اسپیکر کا جوڑا") },
        ]} />
    </Panel>
  </div>;
}
