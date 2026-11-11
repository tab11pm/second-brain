import { useRouteFocus } from "../../use-route-focus";
import { ru } from "../../i18n/ru";

export function Plugins() {
  const ref = useRouteFocus();
  return (
    <section>
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.plugins"]}
      </h1>
      <p>{ru["stub.placeholder"]}</p>
    </section>
  );
}
