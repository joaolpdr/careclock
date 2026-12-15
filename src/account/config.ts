/**
 * Endereço e chave pública do servidor, de `.env.local` (fora do git). Sem eles, a conta fica `unavailable`.
 * O acesso precisa ser literal (`process.env.EXPO_PUBLIC_...`): o Expo troca pelo valor na hora de montar o app.
 */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_KEY;

export const accountConfig: { url: string; publishableKey: string } | null = url && publishableKey ? { url, publishableKey } : null;
