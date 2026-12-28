import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
} from "@second-brain/ui";
import type { Simulator } from "../../../demo/simulator";
import { useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { SettingRow } from "../Settings/SettingRow";

// The reset clears the onboarding flag, so the first-run page is where the user goes next.
export function ResetDemo() {
  const simulator = useSimulator();
  return simulator === null ? null : <ResetSection simulator={simulator} />;
}

function ResetSection({ simulator }: { simulator: Simulator }) {
  const navigate = useNavigate();
  const reset = useMutation({
    meta: { sound: 'remove' },
    mutationFn: () => simulator.resetDemo(),
    onSuccess: () => navigate("/welcome"),
  });
  return (
    <section aria-labelledby="data-demo">
      <SettingRow labelId="data-demo" label={ru["data.demo.title"]} hint={ru["data.demo.hint"]}>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={reset.isPending} loading={reset.isPending}>
              {ru["demo.reset"]}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{ru["demo.reset.title"]}</AlertDialogTitle>
              <AlertDialogDescription>{ru["demo.reset.body"]}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{ru["demo.cancel"]}</AlertDialogCancel>
              <AlertDialogAction onClick={() => reset.mutate()}>{ru["demo.reset.confirm"]}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {reset.isError && <p role="alert">{errorText(reset.error)}</p>}
      </SettingRow>
    </section>
  );
}
