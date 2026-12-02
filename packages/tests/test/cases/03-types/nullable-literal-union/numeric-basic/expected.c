#include "runtime.h"

typedef double Level;
typedef struct { bool has_value; Level value; } opt_Level;

int main(void) {
    TSC_INIT();
    const opt_Level a = {true, 2};
    opt_Level b = {false, 0};
    if (a.has_value) {
        tsc_out_f64((double)(a.value));
        tsc_out_ch('\n');
    }
    b = (opt_Level){true, 1};
    return 0;
}
