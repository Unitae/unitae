import type { TransactionClient } from '~/shared/infra/db.server'
import type { ExportStep } from './export-steps.type'

export function boardSteps(db: TransactionClient): ExportStep[] {
  return [
    {
      name: 'board-sections',
      export: () =>
        db.boardSection.findMany({
          select: { id: true, name: true, order: true },
        }),
    },
    {
      name: 'board-section-visibility-roles',
      export: () =>
        db.boardSectionVisibilityRole.findMany({
          select: { sectionId: true, roleId: true },
        }),
    },
    {
      name: 'board-documents',
      export: () =>
        db.boardDocument.findMany({
          select: {
            id: true,
            title: true,
            uri: true,
            thumbnailUri: true,
            sectionId: true,
            order: true,
            type: true,
            visibleFrom: true,
            visibleUntil: true,
            isHighlighted: true,
            createdAt: true,
          },
        }),
    },
    {
      name: 'board-document-versions',
      export: () =>
        db.boardDocumentVersion.findMany({
          select: {
            id: true,
            documentId: true,
            uri: true,
            thumbnailUri: true,
            versionNumber: true,
            uploadedById: true,
            createdAt: true,
          },
        }),
    },
    {
      name: 'board-dynamic-document-settings',
      export: () =>
        db.boardDynamicDocumentSettings.findMany({
          select: {
            id: true,
            title: true,
            dynamicType: true,
            dynamicRef: true,
            sectionId: true,
            order: true,
            visibleFrom: true,
            visibleUntil: true,
            isHighlighted: true,
            showServices: true,
            appearance: true,
            dynamicConfig: true,
          },
        }),
    },
    {
      name: 'consent-records',
      export: () =>
        db.consentRecord.findMany({
          select: {
            id: true,
            purpose: true,
            consentedAt: true,
            withdrawnAt: true,
            consentVersion: true,
            ipAddress: true,
            userId: true,
          },
        }),
    },
  ]
}
