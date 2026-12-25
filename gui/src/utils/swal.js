import Swal from "sweetalert2";
import { openConfirmDialog } from "@/components/custom/confirmDialogStore";

const THEME = {
  background: "var(--lq-tint, var(--bg-secondary))",
  color: "var(--lq-text, var(--text-main))",
  customClass: {
    popup: "m3-glass-swal-popup",
    confirmButton: "m3-glass-swal-confirm",
    cancelButton: "m3-glass-swal-cancel",
  },
};

export const swalSuccess = (title, text) =>
  Swal.fire({
    ...THEME,
    title,
    text,
    icon: "success",
    confirmButtonColor: "var(--md-sys-color-primary, var(--accent))",
  });

export const swalError = (title, text) =>
  Swal.fire({
    ...THEME,
    title,
    text,
    icon: "error",
    confirmButtonColor: "var(--md-sys-color-primary, var(--accent))",
  });

export const swalConfirm = (title, text, confirmText = "Yes") =>
  openConfirmDialog({
    title,
    text,
    confirmText,
    cancelText: "Cancel",
    variant: "danger",
  });

// fallow-ignore-next-line unused-export
export const swalInfo = (title, text) =>
  Swal.fire({
    ...THEME,
    title,
    text,
    icon: "info",
    confirmButtonColor: "var(--md-sys-color-primary, var(--accent))",
  });
