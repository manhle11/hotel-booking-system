import { Input, type InputProps } from 'antd';
import { digitsOnly } from '../utils/guest-contact';

interface BookingDigitsInputProps extends Omit<InputProps, 'value' | 'onChange' | 'maxLength'> {
  value?: string;
  onChange?: (value: string) => void;
  maxLength: number;
  normalize?: (value: string) => string;
}

export function BookingDigitsInput({
  value,
  onChange,
  maxLength,
  normalize = digitsOnly,
  ...props
}: BookingDigitsInputProps) {
  return (
    <Input
      {...props}
      value={value ?? ''}
      inputMode="numeric"
      maxLength={maxLength}
      onChange={(event) => onChange?.(normalize(event.target.value).slice(0, maxLength))}
      onPaste={(event) => {
        event.preventDefault();
        const input = event.currentTarget;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const pasted = normalize(event.clipboardData.getData('text'));
        const remaining = Math.max(0, maxLength - (input.value.length - (end - start)));
        const next =
          input.value.slice(0, start) + pasted.slice(0, remaining) + input.value.slice(end);
        onChange?.(next);
      }}
    />
  );
}
