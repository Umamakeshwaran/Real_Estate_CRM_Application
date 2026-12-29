"""Decides whether what the speech model wrote can be used as an answer. An empty answer makes the assistant ask again."""
import re

# Asking to stop, or for a person, always goes to the CRM, however unclear or repeated it was.
# Only words the CRM understands belong here (OPT_OUT, MAYBE_STOP and HUMAN in server/src/dialogue.ts). Anything vaguer is safer asked again.
ALWAYS = re.compile(r"\bstop\b|(?:do ?n.?t|not|never) call|unsubscribe|remove (?:me|my)|\bagent\b|\bperson\b|\bhuman\b|\bmanager\b|நிறுத்து|நிறுத்தவும்|ஸ்டாப்|(?:அழைக்க|கூப்பிட|பண்ண) (?:வேண்டாம்|வேணாம்)|(?:அழைக்க|கூப்பிட|கூப்ப)\s*(?:வே(?!ண்டும்|ணும்)|ம்(?![\u0b80-\u0bff]))|அழைக்காத|அழைக்காது|கூப்பிடாத|கூப்பிட(?:ும்)? அது|(?:கால்|கல்|போன்|ஃபோன்|அழைப்பு)\S*\s+(?:\S+\s+)?(?:வேண்டாம்|வேணாம்)|(?:பிட|பெட்)\S*\s+(?:அது\s+)?எங்க|பண்ணாத|[இநி]+[ரற]ுத்து|ரத்துங்க|ரஸ்ட|[ஏஎஅ]ஜெ?[ன்ண்]+ட்|மேனேஜர்|நபரிட|ஆள் ?கிட்ட|बंद कर|कॉल मत|फोन मत|एजेंट|स्टॉप", re.I)


def sure(text, unsure):
    """Drops a guess. `unsure` is the speech model's own view of its answer."""
    return "" if unsure and not ALWAYS.search(text) else text


def once(text):
    """Speech models sometimes write one sentence over and over. "Yes yes yes" becomes "Yes"; a stuck sentence becomes ""."""
    words = text.split()
    plain = [re.sub(r"[^\w\u0900-\u0dff]", "", w).lower() for w in words]
    for size in range(1, 13):
        for at in range(len(words) - 3 * size + 1):
            phrase, end = plain[at:at + size], at + size
            while plain[end:end + size] == phrase:
                end += size
            if end - at < 3 * size or all(w.isdigit() for w in phrase):
                continue
            while end < len(words) and end - at < 99 * size and plain[end] == phrase[(end - at) % size]:
                end += 1  # the last round is often cut short
            if size > 2 and end - at > len(words) / 2 and not ALWAYS.search(text):
                return ""
            return once(" ".join(words[:at + size] + words[end:]))
    return text if any(plain) else ""
