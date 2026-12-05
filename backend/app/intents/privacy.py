import re
import unicodedata

# Remove sensitive fields before evaluating the token count or sending any model request.
PRIVATE_FIELDS = re.compile(
    r"(?:전화\s*번호|휴대\s*전화|핸드폰\s*번호|연락처|실명|본명|이름|"
    r"주민\s*등록\s*번호|주민\s*번호|카드\s*번호|계좌\s*번호|은행\s*계좌|"
    r"집\s*주소|자택\s*주소|거주\s*좌표|GPS|위도|경도|비밀번호|인증\s*번호|잔액|급여|연봉|"
    r"phone(?:\s+number)?|real\s+name|full\s+name|"
    r"account\s+number|card\s+number|latitude|longitude|home\s+address)"
    r"(?:은|는|이|가)?\s*[:=]?[^\n;,!?。]*",
    re.IGNORECASE,
)
EMAIL = re.compile(r"[\w.+-]+@[\w.-]+\.[a-z]{2,}", re.IGNORECASE)
COORDINATES = re.compile(r"[-+]?\d{1,3}\.\d{3,}(?:\s*[,/]\s*[-+]?\d{1,3}\.\d{3,})?")
# Keep date expressions while removing phone, account and other long numbers.
LONG_NUMBERS = re.compile(
    r"(?P<date>(?<![\d.-])20\d\d[-.]\d{1,2}[-.]\d{1,2}(?!\d|[-.]\d))"
    r"|(?<!\d)\+?\d(?:[ .()-]*\d){6,}(?!\d)"
)
MONEY = re.compile(r"(?:[$₩€£]\s*\d[\d,.]*|\d[\d,.]*\s*(?:만|천|억)?\s*원(?![가-힣]))")
STREET_ADDRESS = re.compile(
    r"(?<!\w)[가-힣\d]+(?:로|길|동)\s*\d{1,4}(?:-\d{1,4})?"
    r"(?:\s*(?:번지|[\d-]+\s*(?:동|호|층)))?(?![\w:])",
    re.IGNORECASE,
)
NAMED_PERSON = re.compile(r"(?<!\w)[가-힣]{2,4}\s*(?:님|씨)(?=$|[\s,.;!?]|[와과가은는을를의에한])")


def redact(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = "".join(
        char for char in text if char in "\n\t" or not unicodedata.category(char).startswith("C")
    )
    text = COORDINATES.sub(" ", text)
    text = PRIVATE_FIELDS.sub(" ", text)
    text = EMAIL.sub(" ", text)
    text = STREET_ADDRESS.sub(" ", text)
    text = NAMED_PERSON.sub(" ", text)
    text = MONEY.sub(" ", text)
    text = LONG_NUMBERS.sub(lambda match: match["date"] or " ", text)
    return " ".join(text.split())


def grounded(value: str | None, text: str) -> str | None:
    if value:
        safe = redact(value)
        if safe and safe.casefold() in text.casefold():
            return safe
    return None
