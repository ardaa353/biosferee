import { z } from "zod";

export const confirmationSchema = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{5}$/, "5 haneli doğrulama kodunu girin."),
});
export const accountChangesSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Geçerli bir e-posta adresi girin.")
      .max(320)
      .optional(),
    phone: z
      .string()
      .trim()
      .min(10, "Telefon numarası en az 10 karakter olmalı.")
      .max(30)
      .optional(),
    password: z
      .string()
      .min(8, "Şifre en az 8 karakter olmalı.")
      .max(100)
      .optional(),
  })
  .refine(
    (value) => Boolean(value.email || value.phone || value.password),
    "Değiştirmek istediğiniz en az bir alanı doldurun.",
  );
export const resetPasswordSchema = z
  .object({
    challengeId: z.string().uuid(),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    password: z.string().min(8, "Şifre en az 8 karakter olmalı.").max(100),
    passwordConfirmation: z
      .string()
      .min(8, "Şifre en az 8 karakter olmalı.")
      .max(100),
  })
  .refine((value) => value.password === value.passwordConfirmation, {
    path: ["passwordConfirmation"],
    message: "Şifreler eşleşmiyor.",
  });
export type PendingAccountChanges = {
  email?: string;
  phone?: string;
  passwordHash?: string;
};
