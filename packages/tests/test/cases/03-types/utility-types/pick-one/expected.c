#include "runtime.h"

typedef struct { String name; int32_t age; String email; } User;
typedef struct { String name; } UserName;

static void UserName_free(UserName *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    UserName u = { .name = STR_LIT("Alice") };
    tsc_out_string(u.name);
    tsc_out_ch('\n');
    UserName_free(&u);
    return 0;
}
