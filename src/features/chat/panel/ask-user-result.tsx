

type AskUserResult = {
  question?: string;
  answer?: string;
  selected?: string[];
  multiSelect?: boolean;
};


type AskOtpResult = {
  action?: string;
  ok?: boolean;
  kind?: string;
  destination?: string;
  site?: string;
  question?: string;
  code?: string;
  raw?: string;
  error?: string;
  note?: string;
  identity?: Record<string, string>;
  email?: string;
  phone?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
};
export type { AskUserResult, AskOtpResult };
