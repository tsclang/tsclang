#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_string arr2 = tsc_array_with_string(arr, 1, STR_LIT("x"));
    tsc_out_string(arr2.data[1]);
    tsc_out_ch('\n');
    return 0;
}
