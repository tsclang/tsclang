#include "runtime.h"

typedef struct { int32_t a; String b; } Pair_i32_string;

static void Pair_i32_string_free(Pair_i32_string *self) {
    if (!self) return;
    tsc_string_release(self->b);
}

int main(void) {
    TSC_INIT();
    Pair_i32_string p = { .a = 1, .b = STR_LIT("x") };
    tsc_out_i32(p.a);
    tsc_out_ch('\n');
    tsc_out_string(p.b);
    tsc_out_ch('\n');
    Pair_i32_string_free(&p);
    return 0;
}
