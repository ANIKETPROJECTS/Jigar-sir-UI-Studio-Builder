export function emailError(value: string, max = 35): string {
  const text = value.trim();
  if (value.length > max) return `Maximum ${max} characters`;
  return text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? 'Enter a valid email address' : '';
}

export function phoneError(value: string, max: number): string {
  const text = value.trim();
  if (value.length > max) return `Maximum ${max} characters`;
  if (!text) return '';
  const digits = text.replace(/\D/g, '');
  return !/^\+?[0-9\s()\-]+$/.test(text) || digits.length < 7 || digits.length > 15
    ? 'Enter a valid phone number (7–15 digits)'
    : '';
}

export function gstError(value: string): string {
  const text = value.trim();
  return text && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(text)
    ? 'Enter a valid 15-character GST number'
    : '';
}

export function panError(value: string): string {
  const text = value.trim();
  return text && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text) ? 'Enter a valid PAN number' : '';
}
