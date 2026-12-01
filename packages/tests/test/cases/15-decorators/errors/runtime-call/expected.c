#include "runtime.h"

typedef struct { int _dummy; } Calc;

static int32_t Calc_sqrt_inner(const Calc *self, int32_t x) {
    (void)self;
    return x;
}

static int32_t Calc_sqrt(const Calc *self, int32_t x) {
    if (x < 0) {
        tsc_throw("E411", STR_LIT("too small"));
    }
    return Calc_sqrt_inner(self, x);
}

int main(void) {
    TSC_INIT();
    Calc c = {0};
    tsc_out_i32(Calc_sqrt(&c, 4));
    tsc_out_ch('\n');
    return 0;
}
