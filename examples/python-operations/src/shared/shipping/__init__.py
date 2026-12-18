from srijika_service import Failure


def quote(grams: int) -> int:
    if grams < 0:
        raise Failure(502)
    return 100 + grams // 10
