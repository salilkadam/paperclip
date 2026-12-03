import { z } from "zod";
import { APPROVAL_TYPES } from "../constants.js";
import { multilineTextSchema } from "./text.js";

/**
 * Optional precision pointer an approval may carry in `payload.documentRefs`
 * to pin which linked document the board should read. Board cards link the
 * most recently updated linked document by default.
 */
export const approvalDocumentRefSchema = z.object({
  documentKey: z.string().min(1).max(512),
  issueId: z.string().guid().optional(),
  title: z.string().min(1).max(200).optional(),
});

export type ApprovalDocumentRef = z.infer<typeof approvalDocumentRefSchema>;

/** Approval payload: free-form, except `documentRefs` must be well-formed. */
export const approvalPayloadSchema = z
  .record(z.string(), z.unknown())
  .superRefine((payload, ctx) => {
    if (payload.documentRefs === undefined) return;
    const parsed = z.array(approvalDocumentRefSchema).safeParse(payload.documentRefs);
    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        path: ["documentRefs"],
        message: "payload.documentRefs must be an array of { documentKey, issueId?, title? }",
      });
    }
  });

export const createApprovalSchema = z.object({
  type: z.enum(APPROVAL_TYPES),
  requestedByAgentId: z.string().guid().optional().nullable(),
  payload: approvalPayloadSchema,
  issueIds: z.array(z.string().guid()).optional(),
});

export type CreateApproval = z.infer<typeof createApprovalSchema>;

export const resolveApprovalSchema = z.object({
  decisionNote: multilineTextSchema.optional().nullable(),
});

export type ResolveApproval = z.infer<typeof resolveApprovalSchema>;

export const requestApprovalRevisionSchema = z.object({
  decisionNote: multilineTextSchema.optional().nullable(),
});

export type RequestApprovalRevision = z.infer<typeof requestApprovalRevisionSchema>;

export const resubmitApprovalSchema = z.object({
  payload: approvalPayloadSchema.optional(),
});

export type ResubmitApproval = z.infer<typeof resubmitApprovalSchema>;

export const addApprovalCommentSchema = z.object({
  body: multilineTextSchema.pipe(z.string().min(1)),
});

export type AddApprovalComment = z.infer<typeof addApprovalCommentSchema>;
