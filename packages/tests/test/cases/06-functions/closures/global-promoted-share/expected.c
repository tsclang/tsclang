#include "runtime.h"

static double counter;

static double _lambda_0_f64(void *_env) {
    counter = counter + 1;
    return counter;
}

static double counter = 0.0;

void bump(void) {
    counter = counter + 1;
}

int main(void) {
    TSC_INIT();
    tsc_closure f = {.env = NULL, .fn = (void*)_lambda_0_f64};
    tsc_out_f64((double)(((double (*)(void *))f.fn)(f.env)));
    tsc_out_ch('\n');
    bump();
    tsc_out_f64((double)(counter));
    tsc_out_ch('\n');
    return 0;
}
