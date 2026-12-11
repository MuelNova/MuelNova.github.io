export function embeddedCvDefine(pdf) {
  return {
    __ZM_PREVIEW_CV_PDF__: JSON.stringify({
      href: 'data:application/pdf;base64,' + pdf.toString('base64'),
      bytes: pdf.byteLength,
    }),
  }
}
