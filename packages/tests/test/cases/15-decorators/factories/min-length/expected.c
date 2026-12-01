#include "runtime.h"

typedef struct { int _dummy; } Validator;

static void Validator_check_inner(const Validator *self, String s) {
    (void)self;
    String _tmp_0 = tsc_string_concat(STR_LIT("ok: "), s);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
}

static void Validator_check(const Validator *self, String s) {
    if (s.length < 3) {
        tsc_out_str("too short\n");
    } else {
        Validator_check_inner(self, s);
    }
}

int main(void) {
    TSC_INIT();
    Validator v = {0};
    Validator_check(&v, STR_LIT("hi"));
    Validator_check(&v, STR_LIT("hello"));
    return 0;
}
