#include "runtime.h"

typedef struct { double _0; double _1; } Point;

int main(void) {
    TSC_INIT();
    const Point p = {._0 = 3.0, ._1 = 4.0};
    tsc_out_f64((double)(p._0));
    tsc_out_ch('\n');
    tsc_out_f64((double)(p._0));
    tsc_out_ch('\n');
    return 0;
}
