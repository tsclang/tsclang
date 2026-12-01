#include "runtime.h"

typedef struct { double v; } Cell;

static Cell c;

static double _lambda_0_f64(void *_env) {
    c.v = c.v + 1;
    return c.v;
}

static Cell c = { .v = 1 };

int main(void) {
    TSC_INIT();
    tsc_closure f = {.env = NULL, .fn = (void*)_lambda_0_f64};
    tsc_out_f64((double)(((double (*)(void *))f.fn)(f.env)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(c.v));
    tsc_out_ch('\n');
    return 0;
}
