import { jsPDF } from "jspdf";
import regularFontUrl from "@/assets/fonts/DejaVuSans.ttf?url";
import boldFontUrl from "@/assets/fonts/DejaVuSans-Bold.ttf?url";
import type { Quote, Customer, Contact, Enquiry } from "@/mock/types";
import type { Db } from "@/mock/types";
import { quoteTotals } from "@/mock/live-data";
import { fmtDate } from "@/lib/format";

function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function loadFont(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load the quotation PDF font.");
  return bytesToBase64(await response.arrayBuffer());
}

type QuotePdfFonts = { regular: string; bold: string };
let fontPromise: Promise<QuotePdfFonts> | undefined;

export function prepareQuotePdfFonts(): Promise<QuotePdfFonts> {
  if (!fontPromise) {
    fontPromise = Promise.all([loadFont(regularFontUrl), loadFont(boldFontUrl)])
      .then(([regular, bold]) => ({ regular, bold }))
      .catch((error: unknown) => {
        fontPromise = undefined;
        throw error;
      });
  }
  return fontPromise;
}

type QuotePdfInput = {
  quote: Quote;
  customer?: Customer;
  contact?: Contact;
  enquiry?: Enquiry;
  company: NonNullable<Db["companyInfo"]>;
  preparedBy: string;
};

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN = 15;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const INK: [number, number, number] = [27, 35, 72];
const MUTED: [number, number, number] = [102, 111, 133];
const PURPLE: [number, number, number] = [71, 69, 196];
const PALE: [number, number, number] = [246, 247, 251];
const BORDER: [number, number, number] = [222, 225, 234];

function currency(value: number): string {
  return `₹${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function cleanFilename(value: string): string {
  return value.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "");
}

export function createQuotePdf(input: QuotePdfInput, fonts: { regular: string; bold: string }): jsPDF {
  const { quote, customer, contact, enquiry, company } = input;
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  pdf.addFileToVFS("DejaVuSans.ttf", fonts.regular);
  pdf.addFont("DejaVuSans.ttf", "PRISMSans", "normal");
  pdf.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
  pdf.addFont("DejaVuSans-Bold.ttf", "PRISMSans", "bold");
  pdf.setFont("PRISMSans", "normal");

  const pageBottom = PAGE_HEIGHT - 20;
  let cursorY = MARGIN;

  const setText = (color: [number, number, number], size: number, bold = false) => {
    pdf.setTextColor(...color);
    pdf.setFont("PRISMSans", bold ? "bold" : "normal");
    pdf.setFontSize(size);
  };
  const paragraph = (value: string, x: number, y: number, width: number, size = 9, color = INK, lineHeight = 4.7) => {
    if (!value.trim()) return y;
    setText(color, size);
    const lines = pdf.splitTextToSize(value, width) as string[];
    for (const line of lines) {
      if (y + lineHeight > pageBottom) {
        pdf.addPage();
        y = MARGIN + 7;
      }
      pdf.text(line, x, y);
      y += lineHeight;
    }
    return y;
  };
  const sectionLabel = (label: string, x: number, y: number) => {
    setText(MUTED, 7.5, true);
    pdf.text(label.toUpperCase(), x, y);
  };
  const rightText = (value: string, x: number, y: number, size = 9, color = INK, bold = false) => {
    setText(color, size, bold);
    pdf.text(value, x, y, { align: "right" });
  };

  setText(INK, 17, true);
  pdf.text(company.name || "PRISM", MARGIN, cursorY + 7);
  setText(MUTED, 8);
  const companyDetails = [
    company.division,
    company.address,
    [company.mobile && `Mobile ${company.mobile}`, company.telephone && `Tel ${company.telephone}`].filter(Boolean).join("  ·  "),
    [company.email, company.website].filter(Boolean).join("  ·  "),
    company.pan && `PAN ${company.pan}`,
    company.gst && `GSTIN ${company.gst}`,
  ].filter(Boolean);
  let companyY = cursorY + 13;
  for (const detail of companyDetails) {
    const wrapped = pdf.splitTextToSize(detail, 112) as string[];
    for (const line of wrapped) {
      pdf.text(line, MARGIN, companyY);
      companyY += 4;
    }
  }

  const titleX = PAGE_WIDTH - MARGIN;
  rightText("QUOTATION", titleX, cursorY + 6, 9, MUTED, true);
  rightText(`${quote.QuoteNo}  ·  V${quote.VersionNo}`, titleX, cursorY + 13, 9, INK, true);
  rightText(`Quote date  ${fmtDate(quote.QuoteDate)}`, titleX, cursorY + 19, 8, MUTED);
  rightText(`Valid until  ${fmtDate(quote.ValidTill)}`, titleX, cursorY + 24, 8, MUTED);
  setText(PURPLE, 7.5, true);
  pdf.roundedRect(PAGE_WIDTH - MARGIN - 33, cursorY + 28, 33, 7, 2, 2, "F");
  pdf.setTextColor(255, 255, 255);
  pdf.text(quote.QuoteStatus.toUpperCase(), PAGE_WIDTH - MARGIN - 16.5, cursorY + 32.7, { align: "center" });

  cursorY = Math.max(companyY, cursorY + 39) + 3;
  pdf.setDrawColor(...PURPLE);
  pdf.setLineWidth(0.7);
  pdf.line(MARGIN, cursorY, PAGE_WIDTH - MARGIN, cursorY);
  cursorY += 8;

  const cardY = cursorY;
  const cardHeight = 42;
  const halfWidth = (CONTENT_WIDTH - 5) / 2;
  pdf.setFillColor(...PALE);
  pdf.setDrawColor(...BORDER);
  pdf.roundedRect(MARGIN, cardY, halfWidth, cardHeight, 2, 2, "FD");
  pdf.roundedRect(MARGIN + halfWidth + 5, cardY, halfWidth, cardHeight, 2, 2, "FD");
  sectionLabel("Billed to", MARGIN + 5, cardY + 7);
  sectionLabel("Quote reference", MARGIN + halfWidth + 10, cardY + 7);
  setText(INK, 10, true);
  pdf.text(customer?.CustName || "Client", MARGIN + 5, cardY + 14);
  setText(INK, 8);
  let clientY = cardY + 19;
  const clientDetails = [
    contact?.ContPerson ? `Attention: ${contact.ContPerson}` : customer?.ContactPerson,
    customer?.CustAddress,
    customer?.CustMail,
    customer?.Mobile ? `Mobile ${customer.Mobile}` : "",
    customer?.PanNum ? `PAN ${customer.PanNum}` : "",
    customer?.GstNum ? `GSTIN ${customer.GstNum}` : "",
  ].filter(Boolean) as string[];
  for (const line of clientDetails) {
    const wrapped = pdf.splitTextToSize(line, halfWidth - 10) as string[];
    for (const part of wrapped) {
      if (clientY < cardY + cardHeight - 1) pdf.text(part, MARGIN + 5, clientY);
      clientY += 3.2;
    }
  }
  setText(INK, 9, true);
  pdf.text(enquiry?.EnqNo || "—", MARGIN + halfWidth + 10, cardY + 14);
  setText(MUTED, 8);
  const reference = enquiry?.Requirement || "Marketing enquiry";
  const referenceLines = pdf.splitTextToSize(reference, halfWidth - 10) as string[];
  pdf.text(referenceLines.slice(0, 3), MARGIN + halfWidth + 10, cardY + 20);
  cursorY = cardY + cardHeight + 9;

  const columns = [
    { label: "SERVICE", width: 54, align: "left" as const },
    { label: "TIME", width: 18, align: "right" as const },
    { label: "RATE", width: 24, align: "right" as const },
    { label: "AMOUNT", width: 27, align: "right" as const },
    { label: "DISCOUNT", width: 25, align: "right" as const },
    { label: "NET", width: 30, align: "right" as const },
  ];
  const tableHeader = (continued = false) => {
    const headerHeight = 9;
    pdf.setFillColor(...INK);
    pdf.roundedRect(MARGIN, cursorY, CONTENT_WIDTH, headerHeight, 1.5, 1.5, "F");
    setText([255, 255, 255], 7, true);
    let x = MARGIN + 4;
    for (const column of columns) {
      const tx = column.align === "left" ? x : x + column.width - 4;
      pdf.text(column.label, tx, cursorY + 5.8, { align: column.align });
      x += column.width;
    }
    if (continued) {
      setText(MUTED, 7);
      pdf.text("Continued", PAGE_WIDTH - MARGIN, cursorY - 2, { align: "right" });
    }
    cursorY += headerHeight;
  };
  tableHeader();

  quote.Lines.forEach((line, index) => {
    setText(INK, 8);
    const serviceLines = pdf.splitTextToSize(line.AccServiceType || "Service", columns[0].width - 8) as string[];
    const rowHeight = Math.max(9, serviceLines.length * 4.2 + 4);
    if (cursorY + rowHeight > pageBottom) {
      pdf.addPage();
      cursorY = MARGIN + 7;
      tableHeader(true);
    }
    if (index % 2 === 1) {
      pdf.setFillColor(250, 250, 252);
      pdf.rect(MARGIN, cursorY, CONTENT_WIDTH, rowHeight, "F");
    }
    pdf.setDrawColor(...BORDER);
    pdf.line(MARGIN, cursorY + rowHeight, PAGE_WIDTH - MARGIN, cursorY + rowHeight);
    let x = MARGIN + 4;
    pdf.text(serviceLines, x, cursorY + 5.6);
    x += columns[0].width;
    const values = [
      `${line.EstHrs}:${String(line.EstMin).padStart(2, "0")}`,
      currency(line.Rate),
      currency(line.Amount),
      line.LineDiscountAmt > 0 ? currency(line.LineDiscountAmt) : "—",
      currency(Math.max(0, line.Amount - line.LineDiscountAmt)),
    ];
    for (let valueIndex = 0; valueIndex < values.length; valueIndex++) {
      const column = columns[valueIndex + 1]!;
      rightText(values[valueIndex]!, x + column.width - 4, cursorY + 5.6, 7.2);
      x += column.width;
    }
    cursorY += rowHeight;
  });

  const totals = quoteTotals(
    quote.Lines,
    quote.DiscountAmt,
    quote.DiscountDeferredFlg,
    quote.CreditAppliedAmt,
    quote.GstTreatment,
    quote.GstRate,
  );
  const summaryRows: [string, string, boolean?][] = [
    ["Subtotal", currency(totals.SubTotal)],
    ...(totals.LineDiscountAmt ? [["Service discounts", `− ${currency(totals.LineDiscountAmt)}`] as [string, string]] : []),
    ...(totals.AppliedQuoteDiscountAmt ? [["Quote discount", `− ${currency(totals.AppliedQuoteDiscountAmt)}`] as [string, string]] : []),
    ...(totals.CreditAppliedAmt ? [["Client credit applied", `− ${currency(totals.CreditAppliedAmt)}`] as [string, string]] : []),
    ["Taxable amount", currency(totals.TaxableAmount)],
    ...(quote.GstTreatment === "INTRA" ? [
      [`CGST (${(quote.GstRate ?? 18) / 2}%)`, currency(totals.CgstAmt)] as [string, string],
      [`SGST (${(quote.GstRate ?? 18) / 2}%)`, currency(totals.SgstAmt)] as [string, string],
    ] : []),
    ...(quote.GstTreatment === "INTER" ? [[`IGST (${quote.GstRate ?? 18}%)`, currency(totals.IgstAmt)] as [string, string]] : []),
  ];
  const summaryHeight = summaryRows.length * 6 + 12;
  if (cursorY + summaryHeight > pageBottom) {
    pdf.addPage();
    cursorY = MARGIN + 8;
  } else {
    cursorY += 5;
  }
  const summaryWidth = 90;
  const summaryX = PAGE_WIDTH - MARGIN - summaryWidth;
  for (const [label, value] of summaryRows) {
    setText(MUTED, 8);
    pdf.text(label, summaryX, cursorY);
    rightText(value, PAGE_WIDTH - MARGIN, cursorY, 8, INK);
    cursorY += 6;
  }
  pdf.setDrawColor(...PURPLE);
  pdf.setLineWidth(0.5);
  pdf.line(summaryX, cursorY - 2, PAGE_WIDTH - MARGIN, cursorY - 2);
  cursorY += 4;
  setText(INK, 10, true);
  pdf.text("TOTAL INCLUDING GST", summaryX, cursorY);
  rightText(currency(totals.TotalAmt), PAGE_WIDTH - MARGIN, cursorY, 10, PURPLE, true);
  cursorY += 8;

  if (totals.DeferredDiscountAmt > 0) {
    cursorY = paragraph(
      `${currency(totals.DeferredDiscountAmt)} reserved for the client's next project; it is not deducted from this quotation.`,
      summaryX,
      cursorY,
      summaryWidth,
      7.5,
      [150, 102, 23],
      4,
    ) + 2;
  }
  if (quote.ScopeOfWork) {
    cursorY += 3;
    sectionLabel("Scope of work / notes", MARGIN, cursorY);
    cursorY += 5;
    cursorY = paragraph(quote.ScopeOfWork, MARGIN, cursorY, CONTENT_WIDTH, 8.5) + 2;
  }
  if (quote.Terms) {
    cursorY += 3;
    sectionLabel("Terms & conditions", MARGIN, cursorY);
    cursorY += 5;
    cursorY = paragraph(quote.Terms, MARGIN, cursorY, CONTENT_WIDTH, 8.5) + 2;
  }
  if (input.preparedBy) {
    cursorY += 3;
    setText(MUTED, 8);
    pdf.text(`Prepared by ${input.preparedBy}`, MARGIN, cursorY);
  }

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    pdf.setPage(page);
    pdf.setDrawColor(...BORDER);
    pdf.setLineWidth(0.3);
    pdf.line(MARGIN, PAGE_HEIGHT - 14, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 14);
    setText(MUTED, 7);
    pdf.text(`${company.name || "PRISM"}  ·  ${quote.QuoteNo}  ·  Generated from PRISM Pre-Booking`, MARGIN, PAGE_HEIGHT - 9);
    pdf.text(`Page ${page} of ${pageCount}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 9, { align: "right" });
  }
  return pdf;
}

export async function downloadQuotePdf(input: QuotePdfInput): Promise<void> {
  const fonts = await prepareQuotePdfFonts();
  const pdf = createQuotePdf(input, fonts);
  const filename = `${cleanFilename(input.quote.QuoteNo)}-v${input.quote.VersionNo}.pdf`;
  pdf.save(filename || "quotation.pdf");
}

export { currency as formatQuoteCurrency };
