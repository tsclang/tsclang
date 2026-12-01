#include "runtime.h"

typedef struct { double _0; double _1; double _2; } P;

int main(void) {
    TSC_INIT();
    const P p = {._0 = 1.0, ._1 = 2.0, ._2 = 3.0};
    const P copy = {._0 = p._0, ._1 = p._1, ._2 = p._2};
    tsc_out_f64((double)(copy._0));
    tsc_out_ch('\n');
    tsc_out_f64((double)(copy._2));
    tsc_out_ch('\n');
    return 0;
}
