#include "runtime.h"

typedef struct { String name; } User;
typedef struct { User value; } Box_User;

static User User_new(String name) {
    User self = {0};
    { String _tsc_tmp = name; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static String User_greet(const User *self) {
    return tsc_string_concat(STR_LIT("Hello, "), self->name);
}

static void User_free(User *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static Box_User Box_User_new(User v) {
    Box_User self = {0};
    { User _tsc_tmp = v; tsc_string_retain(_tsc_tmp.name); User_free(&self.value); self.value = _tsc_tmp; }
    User_free(&v);
    return self;
}

static User Box_User_get(Box_User *self) {
    return self->value;
}

static void Box_User_free(Box_User *self) {
    if (!self) return;
    User_free(&self->value);
}

int main(void) {
    TSC_INIT();
    Box_User b = Box_User_new(User_new(STR_LIT("Alice")));
    User _chain_0 = Box_User_get(&b);
    tsc_out_string(User_greet(&_chain_0));
    tsc_out_ch('\n');
    Box_User_free(&b);
    return 0;
}
