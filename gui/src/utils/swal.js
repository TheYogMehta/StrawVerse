import { openConfirmDialog } from "@/components/custom/confirmDialogStore";

export const swalSuccess = (title, text) =>
  openConfirmDialog({
    title,
    text,
    confirmText: "OK",
    cancelText: "",
    variant: "accent",
  });

export const swalError = (title, text) =>
  openConfirmDialog({
    title,
    text,
    confirmText: "OK",
    cancelText: "",
    variant: "danger",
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
  openConfirmDialog({
    title,
    text,
    confirmText: "OK",
    cancelText: "",
    variant: "glass",
  });
