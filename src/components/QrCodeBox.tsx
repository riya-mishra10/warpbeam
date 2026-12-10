import { useEffect, useState } from "react";
import QRCode from "qrcode";

interface Props {
  value: string;
}

export function QrCodeBox({ value }: Props) {
  const [svg, setSvg] = useState<string>("");

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: "svg",
      margin: 1,
      color: {
        dark: "#00F0FF",
        light: "#080C18",
      },
    })
      .then((markup) => {
        if (active) setSvg(markup);
      })
      .catch(() => {
        if (active) setSvg("");
      });
    return () => {
      active = false;
    };
  }, [value]);

  return (
    <div
      className="relative flex h-36 w-36 items-center justify-center overflow-hidden rounded-xl border border-cyan-500/30 bg-[#080C18] p-2 shadow-[0_0_30px_rgba(0,240,255,0.12)]"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
