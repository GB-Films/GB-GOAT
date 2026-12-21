export type PortalDeclaration = {
  id: string; kind: string; status: string; owned: boolean; signedAt?: string;
  content: any; applicationIssue?: string; thirdPartyCurrent?: boolean; effectiveWorkKeys?: string[]; supersededWorkKeys?: string[];
};
export type DeclarationDocument = {
  id: string; documentId: string; projectId?: string; providerId?: string; portalManaged?: boolean;
  signed: boolean; artifactsReady: boolean;
};

export function portalDeclarationCompletionInput(doc: { portalManaged?: boolean; providerId?: string; documentId?: string; declarationKind?: string } | null) {
  if (doc?.portalManaged && doc.providerId && doc.documentId && doc.declarationKind === 'cash_receipt') return { action: 'completeCashReceipt', providerId: doc.providerId, receiptId: doc.documentId };
  if (!doc?.portalManaged || !doc.providerId || !doc.documentId || !['profile', 'representation', 'third_party'].includes(doc.declarationKind || '')) return null;
  return { action: 'completeDeclaration', providerId: doc.providerId, declarationId: doc.documentId };
}

export function declarationDocument(declaration: PortalDeclaration, documents: DeclarationDocument[], providerId: string) {
  return documents.find(doc => doc.portalManaged && doc.documentId === declaration.id && doc.providerId === providerId);
}

export function declarationPresentation(d: PortalDeclaration, providerType: string, doc?: DeclarationDocument) {
  const legacy = d.kind === 'representation' && providerType === 'persona';
  const profile = d.kind === 'profile';
  const thirdParty = d.kind === 'third_party';
  const expiredPermission = thirdParty && d.status === 'active' && d.thirdPartyCurrent === false;
  const declaredCompany = d.kind === 'representation' && d.content.version === 'company-representation-v4';
  const title = profile ? d.content.confirmation ? 'Confirmación de tus datos' : 'Actualización de tus datos'
    : d.kind === 'representation' ? 'Representación de empresa' : 'Permiso para facturar y cobrar por vos';
  const statuses: Record<string, string> = {
    pending_signature: 'Falta tu firma', preparing: 'Documento en preparación', pending_review: profile || thirdParty ? 'Firma guardada · falta aplicar' : 'Firmada · pendiente de revisión',
    applied: 'Aplicada', active: 'Vigente', revoked: 'Revocada', rejected: 'Rechazada',
  };
  const scopeStatus = thirdParty && d.status === 'active' && !expiredPermission && d.effectiveWorkKeys
    ? d.effectiveWorkKeys.length === 0 ? d.supersededWorkKeys?.length ? 'Reemplazada' : 'Sin vigencia'
      : d.supersededWorkKeys?.length ? 'Vigente para algunos trabajos' : undefined
    : undefined;
  const actionable = d.owned && !legacy && ['pending_signature', 'preparing', ...(profile || thirdParty ? ['pending_review'] : [])].includes(d.status);
  const action = !actionable ? null : doc && !doc.signed ? 'sign' : doc?.signed && !doc.artifactsReady ? 'recover' : d.status === 'preparing' ? 'prepare' : d.status === 'pending_review' || doc?.signed ? 'apply' : null;
  return {
    title: legacy ? 'Antecedente del alta anterior' : title,
    status: legacy ? 'Sin acción pendiente' : d.applicationIssue ? 'Falta actualizar la declaración' : declaredCompany && d.status === 'applied' ? 'Representación declarada · habilitada' : scopeStatus || (expiredPermission ? 'Sin vigencia' : undefined) || statuses[d.status] || d.status,
    explanation: legacy ? 'Esta solicitud de representación pertenece al circuito anterior. No necesitás firmarla para actualizar tus datos personales; hacelo desde Mis datos.'
      : profile && d.status === 'applied' ? 'Estos cambios ya se aplicaron con tu firma. Se conserva el documento como constancia.'
      : profile && d.status === 'pending_review' ? 'Tu firma está guardada. Falta aplicar los datos.'
      : profile ? 'Al firmar declarás que los datos son verídicos y autorizás su aplicación automática, sin revisión administrativa posterior.'
      : declaredCompany ? 'Declarás bajo tu responsabilidad que tenés facultades para representar a la empresa y firmar en su nombre. Al completar tu firma se habilita la representación; adjuntar el poder es opcional.'
      : d.kind === 'representation' ? 'Presentación del circuito anterior de representación empresarial. Podés completar la nueva declaración desde Mis datos; el poder es opcional y no requiere esperar una revisión.'
      : thirdParty && d.status === 'pending_review' ? d.applicationIssue || 'Tu firma está guardada. El permiso todavía no se aplicó.'
      : scopeStatus === 'Reemplazada' ? 'Una firma posterior reemplazó esta autorización. El PDF firmado queda como constancia.'
      : scopeStatus === 'Sin vigencia' ? 'El PDF firmado se conserva en el historial.'
      : scopeStatus === 'Vigente para algunos trabajos' ? 'Una firma posterior reemplazó esta autorización en parte de los trabajos.'
      : d.applicationIssue || (d.status === 'revoked' ? 'Este permiso fue revocado. Se conserva como constancia.'
        : expiredPermission ? 'Podés reutilizar estos datos para firmar un permiso nuevo.'
        : d.status === 'active' ? 'El tercero puede facturar y cobrar los trabajos incluidos.'
        : 'Al firmar, autorizás al tercero a facturar y cobrar los trabajos incluidos. El permiso se aplica automáticamente.'),
    action: d.applicationIssue ? null : action,
    missingDocument: actionable && !d.applicationIssue && !action && !doc,
  };
}

export function declarationCompletionMessage(kind: string, status: string, scope?: { effectiveWorkKeys?: string[]; supersededWorkKeys?: string[] }) {
  if (kind === 'third_party' && status === 'active' && scope?.supersededWorkKeys?.length) {
    return scope.effectiveWorkKeys?.length ? 'Firma guardada. La declaración quedó vigente para los trabajos que figuran en Documentos.'
      : 'Firma guardada en el historial. Una autorización firmada después sigue teniendo prioridad.';
  }
  if (status === 'applied') return kind === 'representation' ? 'Firma comprobada. Tu representación quedó habilitada. Los contratos asignados aparecen en Documentos.' : 'Firma comprobada. Los datos ya están aplicados.';
  if (status === 'pending_review') return kind === 'profile'
    ? 'La firma quedó guardada, pero la aplicación todavía no se completó. Revisá tus datos antes de volver a intentarlo.'
    : kind === 'third_party' ? 'Tu firma está guardada. Revisá tus datos para completar la aplicación.'
    : 'Firma comprobada. Esta autorización quedó pendiente de revisión.';
  if (status === 'pending_signature') return 'Todavía falta completar la firma. Abrí el documento para revisar y firmar.';
  if (status === 'active') return 'Permiso firmado y aplicado a los trabajos seleccionados. La constancia está en Permisos a terceros.';
  return 'Consulta completada. Revisá el estado actualizado de la declaración.';
}
