import { Alert } from '@lobehub/ui/es/Alert/index'

export function FormError({ message }: { message: string }) {
  return message ? (
    <Alert role="alert" type="error" variant="plain" title={message} />
  ) : null
}
