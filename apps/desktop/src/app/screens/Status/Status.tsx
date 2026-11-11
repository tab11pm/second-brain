import { useRouteFocus } from "../../use-route-focus";
import { ru } from "../../i18n/ru";

export function Status() {
  const ref = useRouteFocus();
  return (
    <section>
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.status"]}
      </h1>
      <p>{ru["stub.placeholder"]}</p>
    </section>
  );
}
