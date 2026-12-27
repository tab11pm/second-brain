import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@second-brain/ui";
import { useShell } from "../../core-context";
import { useRouteFocus } from "../../use-route-focus";
import { ru } from "../../i18n/ru";
import { useSounds } from "../../sounds/context";
import { setSoundsEnabled, setSoundsVolume, soundsEnabled, soundsVolume, type SoundVolume } from "../../sounds/settings";
import { Background } from "../Status/Background";
import { SettingRow } from "./SettingRow";

export function AppSettings() {
  const ref = useRouteFocus();
  const shell = useShell();
  return (
    <section className="space-y-2">
      <h1 ref={ref} tabIndex={-1}>
        {ru["settings.app"]!}
      </h1>
      {shell !== null && <p className="text-[15px] text-muted-foreground">{ru["settings.app.lead"]}</p>}
      <Background />
      <Sounds />
    </section>
  );
}

// The switch is silent by itself: turning it off must be silent, turning it on plays `on`.
function Sounds() {
  const sounds = useSounds();
  const [enabled, setEnabled] = useState(soundsEnabled);
  const [volume, setVolume] = useState<SoundVolume>(soundsVolume);
  return (
    <>
      <SettingRow label={ru["sounds.title"]} hint={ru["sounds.hint"]} htmlFor="sounds-switch">
        <Switch
          id="sounds-switch"
          data-sound="none"
          checked={enabled}
          onCheckedChange={(on) => {
            setSoundsEnabled(on);
            setEnabled(on);
            if (on) sounds.play("on");
          }}
        />
      </SettingRow>
      <SettingRow label={ru["sounds.volume"]} htmlFor="sounds-volume">
        <Select
          value={volume}
          onValueChange={(v) => {
            // The choice is confirmed by a tap: the option's own tap plays after this, at the new volume.
            setSoundsVolume(v as SoundVolume);
            setVolume(v as SoundVolume);
          }}
        >
          <SelectTrigger id="sounds-volume" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="quiet">{ru["sounds.volume.quiet"]}</SelectItem>
            <SelectItem value="normal">{ru["sounds.volume.normal"]}</SelectItem>
            <SelectItem value="loud">{ru["sounds.volume.loud"]}</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>
    </>
  );
}
