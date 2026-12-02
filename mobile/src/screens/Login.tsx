import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, TextInput, View } from 'react-native';
import { supabase } from '../auth';
import { useTheme } from '../display';
import { Button, Heading, Words } from '../ui';

export function Login() {
  const { colors, text, fonts, radius, space, touch } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn() {
    if (busy) return;
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true);
    setError('');
    const result = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (result.error) {
      setError(result.error.message);
      setBusy(false);
    }
  }

  const input = {
    minHeight: touch.action,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: text.body,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space[4], gap: space[4] }}>
        <Heading>Sign in to MedSathi</Heading>
        <View style={{ gap: space[1] }}>
          <Words bold>Email</Words>
          <TextInput
            accessibilityLabel="Email"
            style={input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
          />
        </View>
        <View style={{ gap: space[1] }}>
          <Words bold>Password</Words>
          <TextInput
            accessibilityLabel="Password"
            style={input}
            value={password}
            onChangeText={setPassword}
            autoCapitalize="none"
            autoComplete="current-password"
            secureTextEntry
            onSubmitEditing={signIn}
          />
        </View>
        {error !== '' && <Words bold accessibilityRole="alert" accessibilityLiveRegion="assertive">{error}</Words>}
        <Button primary label={busy ? 'Signing in…' : 'Sign in'} onPress={signIn} disabled={busy} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
