import { FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";

interface Props {
  onSubmit: (barcode: string) => void;
}

export function ManualEntry({ onSubmit }: Props) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.replace(/\s/g, "");
    if (/^\d{8,13}$/.test(trimmed)) {
      onSubmit(trimmed);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <label htmlFor="manual-barcode" className="text-sm font-medium text-gray-300">
        {t("manual.label")}
      </label>
      <input
        id="manual-barcode"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        value={value}
        // Keep spaces/hyphens out of the value, but allow a pasted barcode to
        // arrive with separators: maxLength must be larger than 13 so the
        // browser does not truncate "8888 2007 1610 3" before we strip them.
        onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 13))}
        placeholder={t("manual.placeholder")}
        className="w-full px-4 py-3 bg-gray-800 border border-control text-gray-100 rounded-xl text-lg focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent placeholder:text-muted"
        maxLength={24}
      />
      <Button
        type="submit"
        variant="secondary"
        disabled={!/^\d{8,13}$/.test(value.replace(/\s/g, ""))}
      >
        {t("manual.checkEligibility")}
      </Button>
    </form>
  );
}
