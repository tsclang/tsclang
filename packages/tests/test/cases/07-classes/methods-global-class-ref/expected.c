#include "runtime.h"

typedef struct { double base; } Runner;
typedef struct { double step; } Counter;

static Counter c;

static double Runner_total(const Runner *self) {
    return self->base + c.step;
}

static void Runner_bump(const Runner *self) {
    (void)self;
    c.step = c.step + 1;
}

static Counter c = { .step = 1 };

int main(void) {
    TSC_INIT();
    Runner r = { .base = 5 };
    tsc_out_f64((double)(Runner_total(&r)));
    tsc_out_ch('\n');
    Runner_bump(&r);
    tsc_out_f64((double)(Runner_total(&r)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(c.step));
    tsc_out_ch('\n');
    return 0;
}
