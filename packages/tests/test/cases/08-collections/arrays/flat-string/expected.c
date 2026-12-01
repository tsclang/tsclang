#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("x"), STR_LIT("y")};
    Array_string arr = {.data = _lit_0, .length = 2, .capacity = 2};
    Array_string arr2 = tsc_array_flat_string(arr);
    tsc_out_u64((uint64_t)arr2.length);
    tsc_out_ch('\n');
    return 0;
}
